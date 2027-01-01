// @ts-nocheck
const noop = () => {};
const ctxStub: any = new Proxy({}, { get: (_t, k) => {
  if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
  if (k === 'measureText') return () => ({ width: 10 });
  if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
  return noop;
}, set: () => true });
(globalThis as any).document = { createElement: () => ({ width: 64, height: 64, getContext: () => ctxStub, style: {} }), createElementNS: () => ({ style: {} }) };
(globalThis as any).window = globalThis;
(globalThis as any).self = globalThis;
const THREE = await import('three');
const { CarModel } = await import('../src/vehicles/CarModel');
const { getCarConfig } = await import('../src/vehicles/cars');
for (const id of ['aurelia', 'kestrel']) {
  const scene = new THREE.Group();
  const cfg = getCarConfig(id);
  const m: any = new CarModel(cfg, scene, { paint: 0xffcc22, player: true } as any);
  const g: any = m.bodyGroup;
  console.log(id, 'children', g.children.length);
  for (const c of g.children) {
    if ((c as any).isMesh) {
      const geo = (c as any).geometry;
      geo.computeBoundingBox();
      const b = geo.boundingBox;
      console.log(' mesh', (c as any).material === (m as any).paintMat ? 'paint' : (c as any).material === (m as any).darkTrim ? 'trim' : 'other', geo.getAttribute('position').count, b.min.toArray().map((v: number) => v.toFixed(2)).join(','), '->', b.max.toArray().map((v: number) => v.toFixed(2)).join(','));
    }
  }
  break;
}
