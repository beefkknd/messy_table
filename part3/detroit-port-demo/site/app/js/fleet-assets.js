// Vehicle GLBs from vehicles/glb/manifest.json: body parts per material, the wheel nodes merged per material into
// turning-wheel parts, measured dims for the traffic, and the detailed level loaded on first need.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { material } from './kit.js';
import { wheelMaterial, tagWheel } from './wheel-shader.js';

export const FALLBACK = {
  sedan: [4.8, 1.9, 1.5], hatchback: [4.2, 1.8, 1.5], suv: [4.9, 2.0, 1.9], pickup: [5.6, 2.1, 1.9], van: [5.4, 2.0, 2.3], coach: [12, 2.6, 3.6],
  estate: [4.9, 1.9, 1.5], 'suv-large': [5.0, 2.0, 1.9], minivan: [5.0, 2.0, 1.9], 'van-small': [4.4, 1.9, 1.9], 'police-suv': [4.9, 2.0, 1.9],
  'tractor-long-nose': [7.7, 2.5, 3.7], 'tractor-long-nose-daycab': [7.0, 2.5, 3.4], 'tractor-coe-daycab': [6.7, 2.5, 3.1], 'tractor-coe-sleeper': [6.7, 2.5, 3.9],
  'rigid-box': [9.8, 2.6, 3.9], 'rigid-tipper': [9.9, 2.6, 3.4],
  'trailer-box': [16, 2.6, 4.1], 'trailer-container': [12.6, 2.5, 3.9], 'trailer-curtain': [13.7, 2.6, 4.1], 'trailer-flatbed-coils': [14.6, 2.5, 2.6], 'trailer-tanker': [13, 2.5, 3.7],
};

const loader = new GLTFLoader();
const WHEEL = /^wheel-\d+-[lr]$/;

function boxAsset(name, [l, w, h]) {
  const trailer = name.startsWith('trailer');
  const body = new THREE.BoxGeometry(l, h, w).translate(trailer ? -l / 2 + 0.9 : 0, h / 2 + 0.25, 0);
  const paint = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, name: 'paint' });
  const lamp = (x) => new THREE.BoxGeometry(0.1, 0.25, w * 0.8).translate(x, 0.9, 0);
  const lampMat = (n) => new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, name: n });
  const parts = [{ geometry: body, material: paint, matName: 'paint', owner: 'base', lampKey: null }];
  if (!trailer) parts.push({ geometry: lamp(l / 2 + 0.05), material: lampMat('veh-headlights'), matName: 'veh-headlights', owner: 'base', lampKey: 'veh-headlights' });
  parts.push({ geometry: lamp(trailer ? -l + 0.85 : -l / 2 - 0.05), material: lampMat('veh-rear-lights'), matName: 'veh-rear-lights', owner: 'base', lampKey: 'veh-rear-lights' });
  body.computeBoundingBox();
  return { name, entry: { name }, parts, bounds: body.boundingBox.clone(), pivots: new Map(), cabBack: null, frontAbove: null };
}

const isLamp = (n) => n === 'veh-headlights' || n === 'veh-rear-lights' || n === 'veh-marker-lights';

// The extreme x of the body above a height: a tractor's cab back (min x above 1.8 m), a trailer's front (max x above 1.3 m).
function extremeX(geometries, above, pick) {
  let best = null;
  for (const g of geometries) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) > above) best = best == null ? p.getX(i) : pick(best, p.getX(i));
  }
  return best;
}

async function loadVehicle(url, entry) {
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const spec = new Map((entry.wheels || []).map((w) => [w.node, w]));
  const parts = [], wheelGeoms = new Map(), body = [];
  const bounds = new THREE.Box3();
  const hub = new THREE.Vector3();
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    let wheel = null;
    for (let a = obj; a && a !== root; a = a.parent) if (WHEEL.test(a.name)) wheel = a;
    const matName = obj.material.name || 'unnamed';
    const g = obj.geometry.clone().applyMatrix4(obj.matrixWorld);
    g.computeBoundingBox();
    bounds.union(g.boundingBox);
    if (wheel) {
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      const w = spec.get(wheel.name);
      wheel.getWorldPosition(hub);
      tagWheel(g, hub, w?.radius_m || hub.y || 0.4, !!w?.steer);
      if (!wheelGeoms.has(matName)) wheelGeoms.set(matName, { src: obj.material, list: [] });
      wheelGeoms.get(matName).list.push(g);
      return;
    }
    body.push(g);
    parts.push({ geometry: g, material: material(obj.material), matName, owner: 'base', lampKey: isLamp(matName) ? matName : null });
  });
  for (const [matName, { src, list }] of wheelGeoms) {
    const g = mergeGeometries(list);
    if (!g) throw new Error(`${url}: wheel parts in ${matName} cannot be merged`);
    parts.push({ geometry: g, material: wheelMaterial(material(src)), matName, owner: 'wheel', lampKey: isLamp(matName) ? matName : null });
  }
  return { name: entry.name, entry, parts, pivots: new Map(), bounds, cabBack: extremeX(body, 1.8, Math.min), frontAbove: extremeX(body, 1.3, Math.max) };
}

// A version for the GLB URLs, so a plain reload picks up rebuilt models: the manifest's own field if it has one, else
// its Last-Modified time (the build rewrites it), else a hash of its text.
async function manifestVersion(url, manifest) {
  if (manifest?.version || manifest?.built) return String(manifest.version || manifest.built);
  let text = JSON.stringify(manifest || {});
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
    text += r.headers.get('last-modified') || '';
  } catch { /* the hash alone still changes with the content */ }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

function measure(name, a) {
  const e = a.entry, b = a.bounds;
  const d = { length: b.max.x - b.min.x, front: b.max.x, rear: -b.min.x, height: b.max.y, width: b.max.z - b.min.z, cx: (b.max.x + b.min.x) / 2, ground: b.min.y };
  if (Math.abs(b.min.y) > 0.02) console.warn(`${name}: lowest point at ${b.min.y.toFixed(3)} m, lifted to the road`);
  const wheels = e.wheels || [];
  const steerX = wheels.filter((w) => w.steer).map((w) => w.centre_m[0]);
  const restX = wheels.filter((w) => !w.steer).map((w) => w.centre_m[0]);
  d.frontAxle = e.front_axle_x_m ?? (steerX.length ? Math.max(...steerX) : b.max.x - 1);
  d.rearAxle = e.rear_axle_x_m ?? (restX.length ? restX.reduce((s, x) => s + x, 0) / restX.length : b.min.x + 1);
  d.wheelbase = Math.max(1, d.frontAxle - d.rearAxle);
  if (name.startsWith('tractor')) {
    d.kingpin = e.fifth_wheel_x_m ?? e.kingpin_x_m ?? -2.55;
    d.cabBack = a.cabBack ?? d.kingpin + 1.6;
  }
  if (name.startsWith('trailer')) {
    d.axle = e.axle_x_m ?? e.axle_x ?? b.min.x + 2.5;
    d.frontX = a.frontAbove ?? b.max.x;
  }
  return d;
}

export async function loadFleet(base, manifest) {
  const entries = new Map((manifest?.vehicles || []).map((e) => [e.name, e]));
  const version = await manifestVersion(base + 'manifest.json', manifest);
  const url = (file) => `${base}${file}?v=${version}`;
  const assets = new Map();
  await Promise.all(
    Object.keys(FALLBACK).map(async (name) => {
      const e = entries.get(name);
      let a = null;
      if (e) a = await loadVehicle(url(e.file), e).catch((err) => console.warn(`fleet ${e.file}: ${err.message}`));
      assets.set(name, a || boxAsset(name, FALLBACK[name]));
    }),
  );
  const dims = {};
  for (const [name, a] of assets) dims[name] = measure(name, a);
  dims.tractor = dims['tractor-long-nose'];
  const details = new Map();
  return {
    assets, dims, version, real: entries.size > 0,
    // The detailed model of a type, loaded once on first request; null when the manifest has none or it fails.
    detail(name) {
      if (!details.has(name)) {
        const e = entries.get(name);
        details.set(name, e?.detail?.file ? loadVehicle(url(e.detail.file), e).catch((err) => (console.warn(`fleet ${e.detail.file}: ${err.message}`), null)) : Promise.resolve(null));
      }
      return details.get(name);
    },
  };
}
