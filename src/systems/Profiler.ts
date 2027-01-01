import * as THREE from 'three';

/**
 * Phase 14 profiler: per-system CPU time and per-category GPU submit counters.
 *
 * Timings are measured with performance.now() around named phases (physics, AI, car models,
 * effects, audio, camera / look, mirrors, scene submit, post, HUD ...). Draw calls, triangles,
 * material switches and shader (program) switches come from light wrappers around the renderer's
 * `renderBufferDirect`, `gl.useProgram` and `gl.bindTexture`. Wrappers only count while
 * `enabled` is true; when the profiler is off they pass every call straight through.
 */

export interface ProfilePhase {
  avgMs: number;
  maxMs: number;
  totalMs: number;
}

export interface ProfileCategory {
  /** Draw calls per frame (main pass + shadow pass + mirror pass) */
  draws: number;
  /** Triangles per frame (instanced geometry counted per instance) */
  tris: number;
  /** Material switches per frame while drawing this category */
  materialSwitches: number;
}

export interface ProfileSnapshot {
  frames: number;
  phases: Record<string, ProfilePhase>;
  counters: {
    drawCalls: number;
    triangles: number;
    materialSwitches: number;
    programSwitches: number;
    textureBinds: number;
    shadowDraws: number;
    shadowMs: number;
  };
  categories: Record<string, ProfileCategory>;
  renderer: {
    programs: number;
    geometries: number;
    textures: number;
  };
  /** Chrome only: JS heap in MB (0 when the browser does not expose performance.memory) */
  heapMb: number;
}

interface PhaseAcc {
  total: number;
  max: number;
}

interface CounterAcc {
  drawCalls: number;
  triangles: number;
  materialSwitches: number;
  programSwitches: number;
  textureBinds: number;
  shadowDraws: number;
  shadowMs: number;
}

function zeroCounters(): CounterAcc {
  return { drawCalls: 0, triangles: 0, materialSwitches: 0, programSwitches: 0, textureBinds: 0, shadowDraws: 0, shadowMs: 0 };
}

export class Profiler {
  enabled = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private attached = false;

  private framePhases = new Map<string, number>();
  private phaseAcc = new Map<string, PhaseAcc>();
  private frameCounters: CounterAcc = zeroCounters();
  private counterAcc: CounterAcc = zeroCounters();
  private frameCats = new Map<string, ProfileCategory>();
  private catAcc = new Map<string, ProfileCategory>();
  private frames = 0;

  private lastMaterial: THREE.Material | null = null;
  private lastProgram: WebGLProgram | null = null;

  private roots: Array<{ root: THREE.Object3D; name: string }> = [];
  private catCache = new WeakMap<THREE.Object3D, string>();
  private shadowDepth = 0;

  /**
   * Install the counting hooks once. Call before enabling the profiler (the game does this in
   * init). Hooks check `enabled` first and otherwise only forward the original call.
   */
  attach(renderer: THREE.WebGLRenderer): void {
    if (this.attached) return;
    this.attached = true;
    this.renderer = renderer;
    const self = this;

    // --- Renderer draw calls, material switches, triangles, categories ---
    const r = renderer as unknown as {
      renderBufferDirect: (
        camera: THREE.Camera,
        scene: THREE.Scene,
        geometry: THREE.BufferGeometry | null,
        material: THREE.Material,
        object: THREE.Object3D,
        group: unknown,
      ) => void;
    };
    const origRBD = r.renderBufferDirect.bind(renderer);
    r.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
      if (self.enabled) {
        const c = self.frameCounters;
        c.drawCalls++;
        const switched = material !== self.lastMaterial;
        if (switched) {
          self.lastMaterial = material;
          c.materialSwitches++;
        }
        let tris = 0;
        if (geometry) {
          const index = geometry.index;
          const pos = geometry.attributes.position;
          const n = index ? index.count : pos ? pos.count : 0;
          tris = n / 3;
          const inst = object as unknown as { isInstancedMesh?: boolean; count?: number };
          if (inst.isInstancedMesh) tris *= inst.count ?? 1;
        }
        c.triangles += tris;
        const cat = self.classify(object);
        let e = self.frameCats.get(cat);
        if (!e) {
          e = { draws: 0, tris: 0, materialSwitches: 0 };
          self.frameCats.set(cat, e);
        }
        e.draws++;
        e.tris += tris;
        // A switch is counted on the category that receives the new material.
        if (switched) e.materialSwitches++;
      }
      return origRBD(camera, scene, geometry, material, object, group);
    };

    // --- GL program / texture binds ---
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const anyGl = gl as unknown as {
      useProgram: (p: WebGLProgram | null) => void;
      bindTexture: (target: number, texture: WebGLTexture | null) => void;
    };
    const origUseProgram = anyGl.useProgram.bind(gl);
    anyGl.useProgram = function (p) {
      if (self.enabled && p !== self.lastProgram) {
        self.lastProgram = p;
        self.frameCounters.programSwitches++;
      }
      return origUseProgram(p);
    };
    const origBindTexture = anyGl.bindTexture.bind(gl);
    anyGl.bindTexture = function (target, texture) {
      if (self.enabled) self.frameCounters.textureBinds++;
      return origBindTexture(target, texture);
    };

    // --- Shadow pass (inside renderer.render) ---
    const sm = renderer.shadowMap as unknown as {
      render: (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera) => void;
    };
    if (sm && typeof sm.render === 'function') {
      const origShadow = sm.render.bind(sm);
      sm.render = function (lights, scene, camera) {
        if (!self.enabled) return origShadow(lights, scene, camera);
        const d0 = self.frameCounters.drawCalls;
        const t0 = performance.now();
        self.shadowDepth++;
        try {
          return origShadow(lights, scene, camera);
        } finally {
          self.shadowDepth--;
          self.frameCounters.shadowMs += performance.now() - t0;
          self.frameCounters.shadowDraws += self.frameCounters.drawCalls - d0;
        }
      };
    }
  }

  /** Register the scene roots used to attribute draw calls to a system (call before profiling). */
  setRoots(entries: Array<{ root: THREE.Object3D; name: string }>): void {
    this.roots = entries.slice();
    this.catCache = new WeakMap();
  }

  private classify(object: THREE.Object3D): string {
    const cached = this.catCache.get(object);
    if (cached) return cached;
    let node: THREE.Object3D | null = object;
    let name = 'other';
    while (node) {
      for (let i = 0; i < this.roots.length; i++) {
        if (this.roots[i].root === node) {
          name = this.roots[i].name;
          break;
        }
      }
      if (name !== 'other') break;
      node = node.parent;
    }
    this.catCache.set(object, name);
    return name;
  }

  /** Start measuring a new frame (call once per frame before the frame's work). */
  beginFrame(): void {
    if (!this.enabled) return;
    this.framePhases.clear();
    this.frameCats.clear();
    this.frameCounters.drawCalls = 0;
    this.frameCounters.triangles = 0;
    this.frameCounters.materialSwitches = 0;
    this.frameCounters.programSwitches = 0;
    this.frameCounters.textureBinds = 0;
    this.frameCounters.shadowDraws = 0;
    this.frameCounters.shadowMs = 0;
    this.lastMaterial = null;
    this.lastProgram = null;
  }

  /** Close the frame: add its phases and counters to the running sums. */
  endFrame(): void {
    if (!this.enabled) return;
    this.frames++;
    for (const [name, ms] of this.framePhases) {
      let a = this.phaseAcc.get(name);
      if (!a) {
        a = { total: 0, max: 0 };
        this.phaseAcc.set(name, a);
      }
      a.total += ms;
      if (ms > a.max) a.max = ms;
    }
    for (const [name, c] of this.frameCats) {
      let a = this.catAcc.get(name);
      if (!a) {
        a = { draws: 0, tris: 0, materialSwitches: 0 };
        this.catAcc.set(name, a);
      }
      a.draws += c.draws;
      a.tris += c.tris;
      a.materialSwitches += c.materialSwitches;
    }
    const a = this.counterAcc;
    const c = this.frameCounters;
    a.drawCalls += c.drawCalls;
    a.triangles += c.triangles;
    a.materialSwitches += c.materialSwitches;
    a.programSwitches += c.programSwitches;
    a.textureBinds += c.textureBinds;
    a.shadowDraws += c.shadowDraws;
    a.shadowMs += c.shadowMs;
  }

  /** Add elapsed time (ms) to a named phase of the current frame. */
  add(name: string, ms: number): void {
    if (!this.enabled) return;
    this.framePhases.set(name, (this.framePhases.get(name) ?? 0) + ms);
  }

  /** Enable the profiler and start a fresh measurement window. */
  start(renderer?: THREE.WebGLRenderer): void {
    if (renderer) this.attach(renderer);
    this.reset();
    this.enabled = true;
  }

  /** Stop counting (the last snapshot stays available until the next reset). */
  stop(): void {
    this.enabled = false;
  }

  reset(): void {
    this.phaseAcc.clear();
    this.catAcc.clear();
    this.counterAcc = zeroCounters();
    this.frames = 0;
  }

  get frameCount(): number {
    return this.frames;
  }

  /** Averaged per-frame snapshot of the last measurement window. */
  snapshot(): ProfileSnapshot {
    const n = Math.max(1, this.frames);
    const phases: Record<string, ProfilePhase> = {};
    for (const [name, a] of this.phaseAcc) {
      phases[name] = { avgMs: +(a.total / n).toFixed(3), maxMs: +a.max.toFixed(3), totalMs: +a.total.toFixed(2) };
    }
    const categories: Record<string, ProfileCategory> = {};
    for (const [name, a] of this.catAcc) {
      categories[name] = { draws: +(a.draws / n).toFixed(1), tris: Math.round(a.tris / n), materialSwitches: +(a.materialSwitches / n).toFixed(1) };
    }
    const c = this.counterAcc;
    const info = this.renderer?.info;
    const perf = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return {
      frames: this.frames,
      phases,
      counters: {
        drawCalls: +(c.drawCalls / n).toFixed(1),
        triangles: Math.round(c.triangles / n),
        materialSwitches: +(c.materialSwitches / n).toFixed(1),
        programSwitches: +(c.programSwitches / n).toFixed(1),
        textureBinds: +(c.textureBinds / n).toFixed(1),
        shadowDraws: +(c.shadowDraws / n).toFixed(1),
        shadowMs: +(c.shadowMs / n).toFixed(3),
      },
      categories,
      renderer: {
        programs: info?.programs ? info.programs.length : 0,
        geometries: info?.memory.geometries ?? 0,
        textures: info?.memory.textures ?? 0,
      },
      heapMb: perf ? +(perf.usedJSHeapSize / (1024 * 1024)).toFixed(2) : 0,
    };
  }
}
