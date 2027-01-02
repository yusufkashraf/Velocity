import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Procedural wheel builder.
 *
 * The wheel is modelled in its own frame: the axle is the X axis, the outside face points
 * to +X, +Y is up and +Z is the rear of the car. One wheel is built per design for the
 * whole car (front and rear widths are separate builds if they differ) and then drawn on
 * all four corners with InstancedMesh.
 *
 * Parts:
 *  - tyre: lathed profile with a rounded tread shoulder, two circumferential tread
 *    grooves a bulging sidewall and a rim-protector bead
 *  - rim barrel and outer lip
 *  - rim face: real 3D spokes (prism with depth) in six designs
 *  - hub with centre cap and lug nuts (or one centre-lock nut)
 *  - brake disc and caliper (static: they steer but do not spin with the wheel)
 */

export type WheelDesign = 'five' | 'multi' | 'mesh' | 'dish' | 'centreLock' | 'turbine' | 'split' | 'aero';

export interface WheelGeo {
  /** Tyre tube only (used for the ghost car silhouette). */
  tread: THREE.BufferGeometry;
  /** Everything that spins with the wheel, merged by material. */
  spinTire: THREE.BufferGeometry;
  spinRim: THREE.BufferGeometry;
  spinRimDark: THREE.BufferGeometry;
  /** Brake disc and caliper: attached to the steering knuckle, does not spin. */
  staticDisc: THREE.BufferGeometry;
  staticCaliper: THREE.BufferGeometry;
}

const TAU = Math.PI * 2;

/** Revolve a profile ([axial x, radius] pairs) around the X axis. */
function latheX(profile: Array<[number, number]>, segments: number): THREE.BufferGeometry {
  const pts = profile.map(([x, r]) => new THREE.Vector2(r, x));
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** A spoke prism from radius r0 to r1 with depth (axial thickness) and tangential sweep. */
function spokeGeo(
  r0: number,
  r1: number,
  w0: number,
  w1: number,
  x0: number,
  x1: number,
  thick: number,
  sweep = 0,
): THREE.BufferGeometry {
  // corners: end (0 = hub, 1 = rim), side (-1 / +1), face (-1 / +1)
  const pos: number[] = [];
  const idx: number[] = [];
  // vertex index = e*4 + (side>0?2:0) + (face>0?1:0)
  for (let e = 0; e < 2; e++) {
    const r = e ? r1 : r0;
    const w = e ? w1 : w0;
    const x = e ? x1 : x0;
    const sw = e ? sweep : 0;
    for (let s = 0; s < 2; s++) {
      for (let f = 0; f < 2; f++) {
        const side = s ? 1 : -1;
        const face = f ? 1 : -1;
        pos.push(x + face * thick * 0.5, r, side * w + sw);
      }
    }
  }
  // vertex(e, s, f) helper
  const V = (e: number, s: number, f: number): number => e * 4 + s * 2 + f;
  const quad = (a: number, b: number, c: number, d: number): void => {
    idx.push(a, b, c, a, c, d);
  };
  for (let s = 0; s < 2; s++) {
    for (let f = 0; f < 2; f++) {
      // end caps
      quad(V(0, s, f), V(0, s, 1 - f), V(0, 1 - s, 1 - f), V(0, 1 - s, f));
      quad(V(1, s, f), V(1, 1 - s, f), V(1, 1 - s, 1 - f), V(1, s, 1 - f));
    }
  }
  // four side faces
  for (let e = 0; e < 2; e++) {
    const o = 1 - e;
    quad(V(e, 0, 0), V(e, 1, 0), V(o, 1, 0), V(o, 0, 0)); // face -X
    quad(V(e, 0, 1), V(o, 0, 1), V(o, 1, 1), V(e, 1, 1)); // face +X
    quad(V(e, 0, 0), V(o, 0, 0), V(o, 0, 1), V(e, 0, 1)); // side -Z
    quad(V(e, 1, 0), V(e, 1, 1), V(o, 1, 1), V(o, 1, 0)); // side +Z
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Rotate a geometry around the wheel axle (X) and return it. */
function rotX(geo: THREE.BufferGeometry, angle: number): THREE.BufferGeometry {
  geo.rotateX(angle);
  return geo;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geo = parts.length === 1 ? parts[0] : mergeGeometries(parts, false)!;
  if (parts.length > 1) for (const p of parts) p.dispose();
  return geo;
}

export function buildWheelGeometry(design: WheelDesign, R: number, width: number, slick = false): WheelGeo {
  // Wider visual tyre with a taller sidewall than the old build (collider unchanged).
  R *= 1.05; // slightly larger visual tyre (collider and physics unchanged)
  const hw = width * 0.5 * (slick ? 1.16 : 1.18);
  const rimR = R * (slick ? 0.64 : 0.60);

  // ---------------------------------------------------------------- tyre
  // GT3 slick: flat tread, square shoulder, no grooves, bulging sidewall. Road tyre keeps
  // rounded shoulders and cooling grooves.
  const treadProfile: Array<[number, number]> = slick
    ? [
        [-hw * 0.86, rimR],
        [-hw * 0.98, rimR * 1.03],
        [-hw * 1.03, R * 0.80],
        [-hw * 1.04, R * 0.92],
        [-hw * 1.03, R * 0.985],
        [-hw * 1.0, R * 1.0],
        [-hw * 0.97, R * 1.002],
        [-hw * 0.5, R * 1.002],
        [-hw * 0.2, R * 1.002],
        [0, R * 1.002],
        [hw * 0.2, R * 1.002],
        [hw * 0.5, R * 1.002],
        [hw * 0.97, R * 1.002],
        [hw * 1.0, R * 1.0],
        [hw * 1.03, R * 0.985],
        [hw * 1.04, R * 0.92],
        [hw * 1.03, R * 0.80],
        [hw * 0.98, rimR * 1.03],
        [hw * 0.86, rimR],
      ]
    : [
        [-hw * 0.84, rimR],
        [-hw * 0.97, rimR * 1.06],
        [-hw * 1.0, R * 0.78],
        [-hw * 0.99, R * 0.91],
        [-hw * 0.95, R * 0.975],
        [-hw * 0.84, R * 0.998],
        [-hw * 0.64, R * 1.004],
        [-hw * 0.57, R * 0.992],
        [-hw * 0.5, R * 1.004],
        [-hw * 0.2, R * 1.009],
        [-hw * 0.14, R * 0.995],
        [-hw * 0.08, R * 1.009],
        [hw * 0.08, R * 1.009],
        [hw * 0.14, R * 0.995],
        [hw * 0.2, R * 1.009],
        [hw * 0.5, R * 1.004],
        [hw * 0.57, R * 0.992],
        [hw * 0.64, R * 1.004],
        [hw * 0.84, R * 0.998],
        [hw * 0.95, R * 0.975],
        [hw * 0.99, R * 0.91],
        [hw * 1.0, R * 0.78],
        [hw * 0.97, rimR * 1.06],
        [hw * 0.84, rimR],
      ];
  const spinTire = latheX(treadProfile, slick ? 48 : 44);

  // Tyre tube for the ghost look (culled, only the silhouette matters)
  const tread = new THREE.CylinderGeometry(R, R, width * 0.82, 28, 1, true);
  tread.rotateZ(Math.PI / 2);

  // ---------------------------------------------------------------- rim barrel + lip
  const barrelParts: THREE.BufferGeometry[] = [];
  const barrelProfile: Array<[number, number]> = [
    [-hw * 0.82, rimR * 0.9],
    [-hw * 0.76, rimR * 0.94],
    [hw * 0.72, rimR * 0.94],
    [hw * 0.78, rimR * 0.97],
  ];
  barrelParts.push(latheX(barrelProfile, 36));
  // inner dark hub/bell so you never see through the wheel
  barrelParts.push(latheX([[hw * 0.02, rimR * 0.2], [hw * 0.1, rimR * 0.3], [hw * 0.16, rimR * 0.34]], 24));

  const rimParts: THREE.BufferGeometry[] = [];
  const lip = new THREE.TorusGeometry(rimR * 0.95, 0.022, 8, 40);
  lip.rotateY(Math.PI / 2);
  lip.translate(hw * 0.78, 0, 0);
  rimParts.push(lip);
  // thin step ring on the outer barrel
  const step = new THREE.TorusGeometry(rimR * 0.9, 0.012, 6, 40);
  step.rotateY(Math.PI / 2);
  step.translate(hw * 0.62, 0, 0);
  barrelParts.push(step);

  const hubR = rimR * 0.31;
  const hubFaceX = hw * 0.42;

  // ---------------------------------------------------------------- hub + cap + lug nuts
  const hub = new THREE.CylinderGeometry(hubR, hubR * 1.06, hw * 0.52, 28);
  hub.rotateZ(Math.PI / 2);
  hub.translate(hw * 0.2, 0, 0);
  rimParts.push(hub);

  const cap = new THREE.CylinderGeometry(hubR * 0.56, hubR * 0.64, 0.022, 24);
  cap.rotateZ(Math.PI / 2);
  cap.translate(hubFaceX + 0.012, 0, 0);
  const capParts: THREE.BufferGeometry[] = [cap];
  // rim dark centre badge ring
  const badge = new THREE.TorusGeometry(hubR * 0.56, 0.008, 6, 24);
  badge.rotateY(Math.PI / 2);
  badge.translate(hubFaceX + 0.024, 0, 0);
  barrelParts.push(badge);

  if (slick || design === 'centreLock') {
    // Single large centre-lock nut (hexagonal) with a pin. GT3 wheels get the bigger nut.
    const nutR = slick ? hubR * 0.62 : hubR * 0.5;
    const nutL = slick ? 0.072 : 0.055;
    const nut = new THREE.CylinderGeometry(nutR * 0.9, nutR, nutL, 6);
    nut.rotateZ(Math.PI / 2);
    nut.translate(hubFaceX + (slick ? 0.04 : 0.03), 0, 0);
    rimParts.push(nut);
    const pin = new THREE.CylinderGeometry(0.013, 0.013, nutL + 0.02, 10);
    pin.rotateZ(Math.PI / 2);
    pin.translate(hubFaceX + (slick ? 0.075 : 0.055), 0, 0);
    capParts.push(pin);
  } else {
    // Five lug nuts around the hub
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      const nut = new THREE.CylinderGeometry(0.013, 0.013, 0.03, 6);
      nut.rotateZ(Math.PI / 2);
      nut.translate(hubFaceX + 0.01, Math.cos(a) * hubR * 0.72, Math.sin(a) * hubR * 0.72);
      capParts.push(nut);
    }
  }

  // ---------------------------------------------------------------- spoke designs
  const spokes: THREE.BufferGeometry[] = [];
  const faceR0 = hubR * 0.92;
  const faceR1 = rimR * 0.93;
  const spokeX0 = hubFaceX - 0.02;
  const spokeX1 = hw * 0.66;

  const addSpokes = (
    count: number,
    r0: number,
    r1: number,
    w0: number,
    w1: number,
    x0: number,
    x1: number,
    thick: number,
    sweep: number,
    phase = 0,
  ): void => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * TAU;
      const g = spokeGeo(r0, r1, w0, w1, x0, x1, thick, sweep);
      spokes.push(rotX(g, a));
    }
  };

  if (design === 'dish') {
    // Deep-dish wheel: a concave face with wide flat spokes and a thick outer lip
    const dishProfile: Array<[number, number]> = [
      [-hw * 0.1, hubR * 0.9],
      [hw * 0.02, faceR0 * 1.15],
      [hw * 0.2, rimR * 0.52],
      [hw * 0.3, rimR * 0.88],
      [hw * 0.34, rimR * 0.94],
    ];
    const dish = latheX(dishProfile, 36);
    rimParts.push(dish);
    // 5 flat vents (dark inset slots) on the face
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      const slot = new THREE.BoxGeometry(0.02, rimR * 0.22, rimR * 0.13);
      slot.translate(hw * 0.315, rimR * 0.62, 0);
      rotX(slot, a);
      barrelParts.push(slot);
    }
    // raised lip ring on the outer edge
    const lip2 = new THREE.TorusGeometry(rimR * 0.9, 0.028, 8, 40);
    lip2.rotateY(Math.PI / 2);
    lip2.translate(hw * 0.77, 0, 0);
    rimParts.push(lip2);
  } else if (design === 'five') {
    // Five broad tapered spokes, slightly concave
    addSpokes(5, faceR0, faceR1, rimR * 0.19, rimR * 0.105, spokeX0, spokeX1, 0.06, 0);
    // slim accent ridge between each pair
    addSpokes(5, faceR0, faceR1, rimR * 0.035, rimR * 0.022, spokeX0 + 0.025, spokeX1 + 0.025, 0.03, 0, TAU / 10);
  } else if (design === 'multi') {
    // Ten slim spokes in five pairs
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      for (const s of [-1, 1]) {
        const g = spokeGeo(faceR0, faceR1, rimR * 0.075, rimR * 0.05, spokeX0, spokeX1, 0.045, s * rimR * 0.1);
        g.rotateX(a + s * 0.06);
        spokes.push(g);
      }
    }
  } else if (design === 'mesh') {
    // Mesh wheel: straight spokes crossing over a second offset set (Y pattern)
    addSpokes(8, faceR0, faceR1, rimR * 0.07, rimR * 0.045, spokeX0, spokeX1, 0.042, 0);
    addSpokes(8, faceR0 * 1.1, faceR1 * 0.98, rimR * 0.06, rimR * 0.04, spokeX0 + 0.012, spokeX1 + 0.012, 0.036, rimR * 0.16, Math.PI / 8);
  } else if (design === 'turbine') {
    // Fifteen swept turbine blades, directional
    addSpokes(15, faceR0, faceR1, rimR * 0.085, rimR * 0.04, spokeX0, spokeX1, 0.04, rimR * 0.42);
    addSpokes(15, faceR0 * 1.02, faceR1 * 0.98, rimR * 0.03, rimR * 0.02, spokeX0 + 0.022, spokeX1 + 0.022, 0.03, rimR * 0.42);
  } else if (design === 'split') {
    // Five wide split spokes (ten arms in five V pairs) with a bright face
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      for (const s of [-1, 1]) {
        const g = spokeGeo(faceR0, faceR1, rimR * 0.13, rimR * 0.075, spokeX0, spokeX1, 0.055, s * rimR * 0.13);
        g.rotateX(a + s * 0.07);
        spokes.push(g);
      }
    }
  } else if (design === 'aero') {
    // Aero cover disc with five raised spokes and five vent slots
    const cover = new THREE.CylinderGeometry(rimR * 0.9, rimR * 0.92, 0.028, 36);
    cover.rotateZ(Math.PI / 2);
    cover.translate(hw * 0.5, 0, 0);
    rimParts.push(cover);
    addSpokes(5, faceR0, faceR1, rimR * 0.09, rimR * 0.12, spokeX0 + 0.02, spokeX1 - 0.02, 0.05, 0);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + TAU / 10;
      const slot = new THREE.BoxGeometry(0.026, rimR * 0.26, rimR * 0.16);
      slot.translate(hw * 0.51, rimR * 0.62, 0);
      rotX(slot, a);
      barrelParts.push(slot);
    }
  } else {
    // centreLock: ten thin spokes in five pairs
    addSpokes(10, faceR0, faceR1, rimR * 0.085, rimR * 0.055, spokeX0 + 0.02, spokeX1, 0.05, 0);
  }
  rimParts.push(...spokes);

  const spinRim = merge(rimParts);
  barrelParts.push(...capParts);
  const spinRimDark = merge(barrelParts);

  // ---------------------------------------------------------------- brake disc + caliper (static)
  const discR = R * 0.5;
  const disc = new THREE.CylinderGeometry(discR, discR, 0.03, 36);
  disc.rotateZ(Math.PI / 2);
  disc.translate(hw * 0.06, 0, 0);
  const hat = new THREE.CylinderGeometry(discR * 0.44, discR * 0.5, 0.065, 24);
  hat.rotateZ(Math.PI / 2);
  hat.translate(hw * 0.02, 0, 0);
  const staticDisc = merge([disc, hat]);

  // Caliper straddles the disc at the rear-top quadrant (does not spin)
  const cal = new THREE.BoxGeometry(Math.min(0.085, width * 0.34), R * 0.31, R * 0.24);
  cal.translate(0, discR * 0.72, 0);
  cal.rotateX(-0.55);
  cal.translate(hw * 0.06, 0, 0);
  const staticCaliper = cal;

  return { tread, spinTire, spinRim, spinRimDark, staticDisc, staticCaliper };
}
