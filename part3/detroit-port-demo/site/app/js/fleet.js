// Draws the simulated vehicles: one InstancedMesh per vehicle part, paint and lamps per instance,
// trailers coupled at the tractor's kingpin and bent by an off-tracking rear axle.
import * as THREE from 'three';
import { loadAsset } from './kit.js';
import { pointAt } from './geo.js';
import { poolMaterial } from './lights.js';
import { softRectTexture } from './textures.js';

const CAP = { 'tractor-long-nose': 420, default: 420 };
const FALLBACK = {
  sedan: [4.8, 1.9, 1.5], hatchback: [4.2, 1.8, 1.5], suv: [4.9, 2.0, 1.9], pickup: [5.6, 2.1, 1.9], van: [5.4, 2.0, 2.3], coach: [12, 2.6, 3.6],
  'police-suv': [4.9, 2.0, 1.9], 'tractor-long-nose': [7.7, 2.5, 3.7], 'trailer-box': [16, 2.6, 4.1], 'trailer-container': [12.6, 2.5, 3.9],
  'trailer-flatbed-coils': [14.6, 2.5, 2.6], 'trailer-tanker': [13, 2.5, 3.7],
};
const AMBER = new THREE.Color('#e3a72b');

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
  return { name, entry: { name }, parts, bounds: body.boundingBox.clone(), pivots: new Map() };
}

export async function loadFleet(base, manifest) {
  const entries = new Map((manifest?.vehicles || manifest?.assets || manifest?.models || []).map((e) => [e.name, e]));
  const assets = new Map();
  await Promise.all(
    Object.keys(FALLBACK).map(async (name) => {
      const e = entries.get(name);
      let a = null;
      if (e) a = await loadAsset(base + e.file, e).catch((err) => console.warn(`fleet ${e.file}: ${err.message}`));
      assets.set(name, a || boxAsset(name, FALLBACK[name]));
    }),
  );
  const dims = {};
  for (const [name, a] of assets) {
    const e = a.entry, b = a.bounds;
    dims[name] = { length: b.max.x - b.min.x, front: b.max.x, rear: -b.min.x, height: b.max.y, width: b.max.z - b.min.z, cx: (b.max.x + b.min.x) / 2, ground: b.min.y };
    if (Math.abs(b.min.y) > 0.02) console.warn(`${name}: lowest point at ${b.min.y.toFixed(3)} m, lifted to the road`);
    if (name.startsWith('tractor')) Object.assign(dims[name], { kingpin: e.kingpin_x_m ?? -2.55, frontAxle: e.front_axle_x_m ?? 2.78, rearAxle: e.rear_axle_x_m ?? -2.55 });
    if (name.startsWith('trailer')) dims[name].axle = e.axle_x_m ?? e.axle_x ?? b.min.x + 2.5;
  }
  dims.tractor = dims['tractor-long-nose'];
  return { assets, dims, real: entries.size > 0 };
}

export function createFleetView(scene, fleet) {
  const groups = new Map();
  for (const [name, asset] of fleet.assets) {
    const cap = CAP[name] || CAP.default;
    const meshes = asset.parts.map((p) => {
      const m = new THREE.InstancedMesh(p.geometry, p.material, cap);
      m.count = 0;
      m.castShadow = !p.lampKey;
      m.receiveShadow = !p.lampKey;
      m.frustumCulled = false;
      m.userData.part = p;
      m.userData.vehicleType = name;
      if (p.lampKey || p.matName === 'paint') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      scene.add(m);
      return m;
    });
    groups.set(name, { meshes, slots: [], cap, n: 0, dims: fleet.dims[name] });
  }
  // A soft dark patch under every body keeps far vehicles on the road where the sun's shadow map has ended.
  const contact = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000000', map: softRectTexture(), transparent: true, opacity: 0.55, depthWrite: false }), 1600);
  contact.count = 0;
  contact.frustumCulled = false;
  scene.add(contact);
  const local = new THREE.Matrix4(), cm = new THREE.Matrix4();
  let nContact = 0;
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMaterial('#fff1d6'), 800);
  pools.count = 0;
  pools.frustumCulled = false;
  pools.renderOrder = 21;
  scene.add(pools);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color(), head = new THREE.Color(), tail = new THREE.Color(), brake = new THREE.Color(), marker = new THREE.Color();
  const a = { x: 0, y: 0, h: 0 }, b = { x: 0, y: 0, h: 0 };
  let level = 0, followed = null, nPools = 0;
  const poolScale = new THREE.Vector3(7, 1, 7);

  function put(type, v, x, y, h, paint) {
    const g = groups.get(type);
    if (!g || g.n >= g.cap) return;
    const i = g.n++;
    g.slots[i] = v;
    q.setFromAxisAngle(up, h);
    m4.compose(pos.set(x, -(g.dims?.ground || 0), -y), q, one);
    if (nContact < 1600 && g.dims) {
      local.makeScale(g.dims.length + 1.2, 1, g.dims.width + 0.7).setPosition(g.dims.cx, 0.04 + (g.dims.ground || 0), 0);
      contact.setMatrixAt(nContact++, cm.multiplyMatrices(m4, local));
    }
    for (const m of g.meshes) {
      m.setMatrixAt(i, m4);
      const p = m.userData.part;
      if (p.matName === 'paint') m.setColorAt(i, v === followed ? AMBER : paint ? col.set(paint) : col.set('#ffffff'));
      else if (p.lampKey === 'veh-headlights') m.setColorAt(i, head);
      else if (p.lampKey === 'veh-rear-lights') m.setColorAt(i, v.braking ? brake : tail);
      else if (p.lampKey === 'veh-marker-lights') m.setColorAt(i, marker);
    }
  }

  function pool(x, y, h) {
    if (nPools >= 800) return;
    q.setFromAxisAngle(up, h);
    pools.setMatrixAt(nPools++, m4.compose(pos.set(x + Math.cos(h) * 6, 0.07, -(y + Math.sin(h) * 6)), q, poolScale.set(10, 1, 6)));
  }

  function poseRigid(v) {
    const path = v.route.path, half = (v.front + v.rear) * 0.3;
    pointAt(path, v.s + half, a);
    pointAt(path, v.s - half, b);
    const h = Math.atan2(a.y - b.y, a.x - b.x);
    v.pose = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, h };
    put(v.type, v, v.pose.x, v.pose.y, h, v.paint);
  }

  function poseTruck(v) {
    const path = v.route.path;
    pointAt(path, v.s + v.frontAxle, a);
    pointAt(path, v.s + v.rearAxle, b);
    const h = Math.atan2(a.y - b.y, a.x - b.x), c = Math.cos(h), s = Math.sin(h);
    const ox = b.x - c * v.rearAxle, oy = b.y - s * v.rearAxle;
    v.pose = { x: ox, y: oy, h };
    put(v.type, v, ox, oy, h, v.paint);
    const kx = ox + c * v.kingpin, ky = oy + s * v.kingpin;
    const L = Math.abs(v.trailerAxle);
    let sa = v.s + v.kingpin - L;
    for (let k = 0; k < 4; k++) {
      pointAt(path, sa, a);
      sa += Math.hypot(kx - a.x, ky - a.y) - L;
    }
    pointAt(path, sa, a);
    const th = Math.atan2(ky - a.y, kx - a.x);
    v.trailerPose = { x: kx, y: ky, h: th };
    put(v.trailer, v, kx, ky, th, v.trailerPaint);
  }

  return {
    setFollowed(v) {
      followed = v;
    },
    setLevel(l) {
      level = l;
    },
    update(vehicles) {
      head.setRGB(1, 1, 1).multiplyScalar(0.9 + 4 * level);
      tail.setRGB(0.55, 0.04, 0.03).multiplyScalar(0.8 + 3 * level);
      brake.setRGB(1, 0.07, 0.05).multiplyScalar(2.6 + 2.5 * level);
      marker.setRGB(1, 0.55, 0.08).multiplyScalar(0.5 + 3 * level);
      for (const g of groups.values()) g.n = 0;
      nPools = 0;
      nContact = 0;
      for (const v of vehicles) {
        if (v.trailer) poseTruck(v);
        else poseRigid(v);
        const { x, y, h } = v.pose;
        if (level > 0.02) pool(x + Math.cos(h) * v.front, y + Math.sin(h) * v.front, h);
      }
      for (const g of groups.values()) {
        for (const m of g.meshes) {
          m.count = g.n;
          m.instanceMatrix.needsUpdate = true;
          if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
      }
      contact.count = nContact;
      contact.instanceMatrix.needsUpdate = true;
      pools.count = nPools;
      pools.instanceMatrix.needsUpdate = true;
      pools.material.opacity = 0.22 * level;
      pools.visible = level > 0.02;
    },
    pickMeshes() {
      return [...groups.values()].flatMap((g) => g.meshes.filter((m) => m.userData.part.matName === 'paint'));
    },
    vehicleAt(mesh, instanceId) {
      return groups.get(mesh.userData.vehicleType)?.slots[instanceId] || null;
    },
  };
}
