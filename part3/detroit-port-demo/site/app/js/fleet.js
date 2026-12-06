// Draws the simulated vehicles: one InstancedMesh per vehicle part, paint and lamps per instance, wheels that roll with
// the distance driven and steer with the road's curve, trailers coupled at the tractor's fifth wheel and bent by an
// off-tracking rear axle. Vehicles near the camera, and the followed one, swap to the detailed model.
import * as THREE from 'three';
import { pointAt } from './geo.js';
import { poolMaterial } from './lights.js';
import { softRectTexture } from './textures.js';

export { loadFleet } from './fleet-assets.js';

const CAP = 420, DETAIL_CAP = 16, DETAIL_BUDGET = 24;
const NEAR_IN = 55, NEAR_OUT = 75; // m from the camera: swap to detail inside NEAR_IN, back to light beyond NEAR_OUT
const MAX_STEER = 0.6, STEER_EASE = 2.5; // rad; metres driven to close ~63% of the gap to the road's steer
const AMBER = new THREE.Color('#e3a72b');
const DETAIL_SHADOW = new Set(['paint', 'veh-body-black', 'veh-tires', 'veh-windows']); // the parts whose shadow shows

function makeGroup(scene, key, asset, cap, dims, detailed = false) {
  const turn = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const meshes = asset.parts.map((p) => {
    let geometry = p.geometry;
    if (p.owner === 'wheel') {
      geometry = geometry.clone();
      geometry.setAttribute('wheelTurn', turn);
    }
    const m = new THREE.InstancedMesh(geometry, p.material, cap);
    m.count = 0;
    m.visible = false;
    m.castShadow = !p.lampKey && !p.material.transparent && (!detailed || DETAIL_SHADOW.has(p.matName));
    m.receiveShadow = !p.lampKey;
    m.frustumCulled = false;
    m.userData.part = p;
    m.userData.group = key;
    m.userData.vehicleType = key.split('#')[0]; // the picker's mark for a vehicle mesh
    if (p.lampKey || p.matName === 'paint') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    scene.add(m);
    return m;
  });
  return { key, meshes, slots: [], cap, n: 0, dims, turn };
}

// onMeshes(list): told about meshes added after start (detailed models), so the map view can flatten them too.
export function createFleetView(scene, fleet, camera, onMeshes = () => {}) {
  const groups = new Map();
  const light = new Map(), detail = new Map(), asked = new Set();
  for (const [name, asset] of fleet.assets) {
    const g = makeGroup(scene, name, asset, CAP, fleet.dims[name]);
    groups.set(name, g);
    light.set(name, g);
  }
  function detailGroup(name) {
    if (detail.has(name)) return detail.get(name);
    if (!asked.has(name)) {
      asked.add(name);
      fleet.detail(name).then((asset) => {
        if (!asset) return;
        const g = makeGroup(scene, `${name}#detail`, asset, DETAIL_CAP, fleet.dims[name], true);
        const sy = light.get(name).meshes[0].scale.y;
        for (const m of g.meshes) m.scale.y = sy;
        onMeshes(g.meshes);
        g.warm = 2; // drawn with no instances for two frames: buffers upload and shaders compile now, not on first sight
        groups.set(g.key, g);
        detail.set(name, g);
      });
    }
    return null;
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
  const a = { x: 0, y: 0, h: 0 }, b = { x: 0, y: 0, h: 0 }, c1 = { x: 0, y: 0, h: 0 }, c2 = { x: 0, y: 0, h: 0 };
  let level = 0, followed = null, nPools = 0;
  const poolScale = new THREE.Vector3(7, 1, 7);
  const near = [];

  function put(type, v, pose, paint, roll, steer, useDetail) {
    const g = (useDetail && detailGroup(type)) || light.get(type);
    if (!g || g.n >= g.cap) return;
    const i = g.n++;
    g.slots[i] = v;
    q.setFromAxisAngle(up, pose.h);
    m4.compose(pos.set(pose.x, -(g.dims?.ground || 0), -pose.y), q, one);
    if (nContact < 1600 && g.dims) {
      local.makeScale(g.dims.length + 1.2, 1, g.dims.width + 0.7).setPosition(g.dims.cx, 0.04 + (g.dims.ground || 0), 0);
      contact.setMatrixAt(nContact++, cm.multiplyMatrices(m4, local));
    }
    g.turn.setXY(i, roll % 4096, steer);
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

  // Front wheels follow the road's curve at the front axle (bicycle model), eased over the distance driven.
  function steerFor(v, sFront, wheelbase) {
    const path = v.route.path;
    pointAt(path, sFront + 2.5, c1);
    pointAt(path, sFront - 2.5, c2);
    let dh = c1.h - c2.h;
    if (dh > Math.PI) dh -= 2 * Math.PI;
    if (dh < -Math.PI) dh += 2 * Math.PI;
    const target = Math.max(-MAX_STEER, Math.min(MAX_STEER, Math.atan((wheelbase * dh) / 5)));
    const ds = Math.max(0, v.s - (v.steerS ?? v.s));
    v.steerS = v.s;
    v.steer = v.steer == null ? target : v.steer + (target - v.steer) * (1 - Math.exp(-ds / STEER_EASE));
  }

  function poseCar(v, d) {
    const path = v.route.path, half = (v.front + v.rear) * 0.3;
    pointAt(path, v.s + half, a);
    pointAt(path, v.s - half, b);
    v.pose = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, h: Math.atan2(a.y - b.y, a.x - b.x) };
    steerFor(v, v.s + d.frontAxle, d.wheelbase);
  }

  // Front and rear axle on the path; a trailer's axle found by iterating its distance behind the fifth wheel.
  function poseAxles(v, d) {
    const path = v.route.path;
    pointAt(path, v.s + v.frontAxle, a);
    pointAt(path, v.s + v.rearAxle, b);
    const h = Math.atan2(a.y - b.y, a.x - b.x), c = Math.cos(h), s = Math.sin(h);
    const ox = b.x - c * v.rearAxle, oy = b.y - s * v.rearAxle;
    v.pose = { x: ox, y: oy, h };
    steerFor(v, v.s + v.frontAxle, d.wheelbase);
    if (!v.trailer) return;
    const kx = ox + c * v.kingpin, ky = oy + s * v.kingpin;
    const L = Math.abs(v.trailerAxle);
    let sa = v.s + v.kingpin - L;
    for (let k = 0; k < 4; k++) {
      pointAt(path, sa, a);
      sa += Math.hypot(kx - a.x, ky - a.y) - L;
    }
    pointAt(path, sa, a);
    v.trailerPose = { x: kx, y: ky, h: Math.atan2(ky - a.y, kx - a.x) };
    v.trailerRoll = sa;
  }

  function distance(p) {
    return Math.hypot(camera.position.x - p.x, camera.position.y, camera.position.z + p.y);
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
      near.length = 0;
      for (const v of vehicles) {
        const d = fleet.dims[v.type];
        if (v.kingpin != null || v.rigidTruck) poseAxles(v, d);
        else poseCar(v, d);
        const dist = v === followed ? 0 : distance(v.pose);
        v.near = v === followed || dist < (v.near ? NEAR_OUT : NEAR_IN);
        if (v.near) near.push(v), (v.nearDist = dist);
      }
      if (near.length > DETAIL_BUDGET) {
        near.sort((p, r) => p.nearDist - r.nearDist);
        for (let k = DETAIL_BUDGET; k < near.length; k++) near[k].near = false;
      }
      for (const v of vehicles) {
        put(v.type, v, v.pose, v.paint, v.s, v.steer, v.near);
        if (v.trailer) put(v.trailer, v, v.trailerPose, v.trailerPaint, v.trailerRoll, 0, v.near);
        const { x, y, h } = v.pose;
        if (level > 0.02) pool(x + Math.cos(h) * v.front, y + Math.sin(h) * v.front, h);
      }
      for (const g of groups.values()) {
        for (const m of g.meshes) {
          m.count = g.n;
          m.visible = g.n > 0 || g.warm > 0;
          m.instanceMatrix.needsUpdate = true;
          if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
        g.turn.needsUpdate = true;
        if (g.warm > 0) g.warm--;
      }
      contact.count = nContact;
      contact.instanceMatrix.needsUpdate = true;
      pools.count = nPools;
      pools.instanceMatrix.needsUpdate = true;
      pools.material.opacity = 0.22 * level;
      pools.visible = level > 0.02;
    },
    pickMeshes() {
      const list = [...groups.values()].flatMap((g) => g.meshes.filter((m) => m.visible && m.userData.part.matName === 'paint'));
      for (const m of list) m.boundingSphere = null; // instances move every frame; the raycast recomputes it
      return list;
    },
    vehicleAt(mesh, instanceId) {
      return groups.get(mesh.userData.group)?.slots[instanceId] || null;
    },
    // Load every detailed model one at a time while the page is idle, so a close look never waits on a load.
    async preload() {
      for (const name of fleet.assets.keys()) {
        detailGroup(name);
        await fleet.detail(name);
        await new Promise((r) => setTimeout(r, 120));
      }
    },
    // For checks in the console: how many vehicles each group draws this frame.
    counts() {
      return Object.fromEntries([...groups.values()].filter((g) => g.n).map((g) => [g.key, g.n]));
    },
  };
}
