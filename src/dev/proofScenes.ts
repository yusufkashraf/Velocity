/**
 * Dev-only proof scenes rendered in the browser for the fault screenshots.
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { Car, type CarInput } from '../vehicles/Car';
import { CarModel } from '../vehicles/CarModel';
import { getCarConfig } from '../vehicles/cars';
import { defaultSetup } from '../vehicles/CarConfig';
import { SURFACES } from '../engine/Surface';

const DT = 1 / 120;

export interface LockSceneResult {
  carId: string;
  bodyYawDeg: number;
  rearMaxYawDeg: number;
  rearMaxTiltDeg: number;
  frontMaxYawErrorDeg: number;
  steerDeg: number;
  seconds: number;
}

/** Build a top-down scene of the car at full left lock after `seconds` and keep it in the page. */
export function lockScene(carId: string, seconds = 10, throttle = 0.35, view: 'top' | 'threeq' = 'top'): LockSceneResult {
  const old = document.getElementById('proof-canvas');
  if (old) old.remove();
  const cfg = getCarConfig(carId);
  const setup = defaultSetup(cfg);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1280, 720);
  renderer.setPixelRatio(1);
  renderer.domElement.id = 'proof-canvas';
  renderer.domElement.style.position = 'fixed';
  renderer.domElement.style.left = '0';
  renderer.domElement.style.top = '0';
  renderer.domElement.style.zIndex = '9999';
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x20242b);
  const cam = new THREE.PerspectiveCamera(34, 1280 / 720, 0.1, 200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x33363c, 1.15));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 8, 2);
  scene.add(sun);

  // Flat asphalt ground
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.95 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), groundMat);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd8d8d0 });
  for (let i = -6; i <= 6; i++) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.8), lineMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(0, 0.01, i * 6);
    scene.add(dash);
  }

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000), gb);
  const car = new Car(cfg, world);
  car.setSetup(setup);
  car.resetPose(new THREE.Vector3(0, cfg.cogHeight, 0), new THREE.Quaternion());
  const model = new CarModel(cfg, scene, {
    paint: cfg.visuals.paint,
    wheelStyle: 'star',
    wheelColor: cfg.visuals.rim,
    caliperColor: cfg.visuals.caliper,
  });
  const input: CarInput = { throttle, brake: 0, steer: -1, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  const parts = (model as unknown as { wheelParts: Array<{ steer: THREE.Object3D }> }).wheelParts;
  const qi = new THREE.Quaternion();
  const ql = new THREE.Quaternion();
  const up = new THREE.Vector3();
  let rearMaxYaw = 0;
  let rearMaxTilt = 0;
  let frontMaxErr = 0;
  const startR = car.body.rotation();
  const yaw0 = 2 * Math.atan2(startR.y, startR.w);
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) {
    car.step(DT, input, world, () => SURFACES.asphalt);
    world.step();
    car.saveSnapshot();
    model.update(1, car, false, car.speedAbs * 3.6);
    const bq = car.body.rotation();
    qi.set(bq.x, bq.y, bq.z, bq.w).invert();
    for (let w = 0; w < 4; w++) {
      ql.copy(qi).multiply(parts[w].steer.quaternion);
      const yawDeg = (Math.atan2(2 * (ql.w * ql.y + ql.x * ql.z), 1 - 2 * (ql.y * ql.y + ql.x * ql.x)) * 180) / Math.PI;
      up.set(0, 1, 0).applyQuaternion(ql);
      const tiltDeg = (Math.acos(Math.max(-1, Math.min(1, up.y))) * 180) / Math.PI;
      if (w >= 2) {
        rearMaxYaw = Math.max(rearMaxYaw, Math.abs(yawDeg));
        rearMaxTilt = Math.max(rearMaxTilt, tiltDeg);
      } else {
        frontMaxErr = Math.max(frontMaxErr, Math.abs(yawDeg + (car.steerAngle * 180) / Math.PI));
      }
    }
  }
  const p = car.body.translation();
  model.update(1, car, false, car.speedAbs * 3.6);
  const rq = new THREE.Quaternion(car.body.rotation().x, car.body.rotation().y, car.body.rotation().z, car.body.rotation().w);
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(rq);
  const r = new THREE.Vector3(1, 0, 0).applyQuaternion(rq);
  if (view === 'top') {
    // Top-down camera with the car pointing up in the frame
    cam.fov = 40;
    cam.updateProjectionMatrix();
    cam.up.set(f.x, 0, f.z).normalize();
    cam.position.set(p.x, p.y + 8.4, p.z);
    cam.lookAt(p.x, p.y, p.z);
  } else {
    // High three-quarter view (front-left, looking down at the wheels)
    cam.fov = 36;
    cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0);
    cam.position.set(p.x - f.x * 4.6 - r.x * 3.0, p.y + 3.4, p.z - f.z * 4.6 - r.z * 3.0);
    cam.lookAt(p.x, p.y - 0.15, p.z);
  }
  renderer.render(scene, cam);
  const endR = car.body.rotation();
  const yaw1 = 2 * Math.atan2(endR.y, endR.w);
  const out: LockSceneResult = {
    carId,
    bodyYawDeg: +(((yaw1 - yaw0) * 180) / Math.PI).toFixed(1),
    rearMaxYawDeg: +rearMaxYaw.toFixed(3),
    rearMaxTiltDeg: +rearMaxTilt.toFixed(3),
    frontMaxYawErrorDeg: +frontMaxErr.toFixed(3),
    steerDeg: +((car.steerAngle * 180) / Math.PI).toFixed(1),
    seconds,
  };
  model.dispose();
  car.dispose(world);
  world.free();
  return out;
}

/** Draw a simple before/after line chart on a full-window canvas (for the driving-fault shots). */
export function chartShot(opts: {
  title: string;
  subtitle: string;
  xLabel: string;
  yLabel: string;
  series: Array<{ name: string; color: string; points: Array<[number, number]> }>;
  footer?: string;
}): void {
  const old = document.getElementById('proof-canvas');
  if (old) old.remove();
  const canvas = document.createElement('canvas');
  canvas.id = 'proof-canvas';
  canvas.width = 1280;
  canvas.height = 720;
  canvas.style.position = 'fixed';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.zIndex = '9999';
  canvas.style.background = '#14171c';
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#f2f5f8';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText(opts.title, 60, 60);
  ctx.fillStyle = '#9fb0c0';
  ctx.font = '18px sans-serif';
  ctx.fillText(opts.subtitle, 60, 92);
  const L = 100, R = 1220, T = 130, B = 610;
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const s of opts.series) for (const [x, y] of s.points) { xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y); }
  if (yMin > 0) yMin = 0;
  const pad = (yMax - yMin) * 0.08 || 1;
  yMax += pad;
  const X = (x: number) => L + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * (R - L);
  const Y = (y: number) => B - ((y - yMin) / Math.max(1e-6, yMax - yMin)) * (B - T);
  ctx.strokeStyle = '#3a4450';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const yv = yMin + ((yMax - yMin) * i) / 5;
    ctx.beginPath(); ctx.moveTo(L, Y(yv)); ctx.lineTo(R, Y(yv)); ctx.stroke();
    ctx.fillStyle = '#9fb0c0'; ctx.font = '15px sans-serif'; ctx.fillText(yv.toFixed(0), 55, Y(yv) + 5);
  }
  for (let i = 0; i <= 6; i++) {
    const xv = xMin + ((xMax - xMin) * i) / 6;
    ctx.beginPath(); ctx.moveTo(X(xv), T); ctx.lineTo(X(xv), B); ctx.stroke();
    ctx.fillStyle = '#9fb0c0'; ctx.fillText(xv.toFixed(0), X(xv) - 10, B + 24);
  }
  ctx.fillStyle = '#9fb0c0'; ctx.font = '16px sans-serif';
  ctx.fillText(opts.xLabel, R - 120, B + 48);
  ctx.save(); ctx.translate(26, (T + B) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(opts.yLabel, -100, 0); ctx.restore();
  ctx.lineWidth = 4;
  let ly = 145;
  for (const s of opts.series) {
    ctx.strokeStyle = s.color;
    ctx.beginPath();
    s.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(X(x), Y(y)) : ctx.lineTo(X(x), Y(y))));
    ctx.stroke();
    ctx.fillStyle = s.color;
    ctx.fillRect(R - 330, ly - 14, 26, 5);
    ctx.fillStyle = '#dfe7ee';
    ctx.font = '16px sans-serif';
    ctx.fillText(s.name, R - 296, ly - 7);
    ly += 26;
  }
  if (opts.footer) {
    ctx.fillStyle = '#9fb0c0'; ctx.font = '16px sans-serif';
    ctx.fillText(opts.footer, 60, 696);
  }
}
