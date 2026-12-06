// Ground detail traced from the aerial photos (site.json grass, car_parks, gantries, channels; approximate) and the long
// lane stripes on the approach aprons, which follow the lane data. Flat layers are merged paint; frames are instanced boxes.
import * as THREE from 'three';
import { FlatBuilder, flatMaterial } from './meshes.js';
import { grainTexture } from './textures.js';
import { GROUND } from './ground.js';

const PAINT = '#fbfbf8';
const LOT = '#7f8287';
const CHANNEL = '#a7a8a5';
const WALL = '#8c8d8a';
const STEEL = '#b4b8bd';
const PANEL = '#1e2f5e';

function slice(pts, a, b) {
  const out = [];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay) || 1e-6;
    const at = (s) => [ax + ((bx - ax) * (s - acc)) / L, ay + ((by - ay) * (s - acc)) / L];
    if (acc + L >= a && acc <= b) {
      if (!out.length) out.push(at(Math.max(a, acc)));
      out.push(at(Math.min(b, acc + L)));
    }
    acc += L;
  }
  return out;
}

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
  return Math.hypot(ax + dx * t - px, ay + dy * t - py);
}

function lineDist(x, y, pts) {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(x, y, pts[i - 1], pts[i]));
  return d;
}

function inside(x, y, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// Lines between neighbouring lanes, from where the fan has opened to 40 % of the lane pitch (the photo's staggered
// starts) to where the booth paint begins.
function laneStripes(paint, booths) {
  const byNumber = new Map(booths.filter((b) => b.lane).map((b) => [`${b.lane.group}:${b.lane.number}`, b]));
  for (const b of byNumber.values()) {
    const left = byNumber.get(`${b.lane.group}:${b.lane.number - 1}`);
    if (!left) continue;
    const end = b.laneS - 85;
    let start = null;
    for (let s = 0; s < end && start === null; s += 2) {
      const [p] = slice(b.lane.centre, s, s + 0.1);
      if (p && lineDist(p[0], p[1], left.lane.centre) >= 0.4 * b.w) start = s;
    }
    if (start !== null && end - start > 10) paint.ribbon(slice(b.lane.centre, start, end), 0.3, { offset: b.w / 2 });
  }
}

// Double rows of stalls between aisles across the lot. Rows run along the longest straight stretch of a mapped aisle (a
// service road inside the lot) and repeat from it, or along the traced heading when no aisle is mapped. A stall line is kept only where both
// ends sit inside the outline with a margin and clear of every mapped aisle.
function carPark(lot, surface, paint, roads) {
  surface.polygon(lot.outline);
  const d = lot.stall_depth_m, w = lot.stall_width_m, a = lot.aisle_m, M = 2 * d + a;
  const ring = lot.outline;
  const aisles = roads.filter((r) => r.kind === 'service' && r.points.filter(([x, y]) => inside(x, y, ring)).length >= r.points.length * 0.6);
  const ok = ([x, y]) => inside(x, y, ring) && ring.every((p, i) => segDist(x, y, p, ring[(i + 1) % ring.length]) > 0.8) && aisles.every((r) => lineDist(x, y, r.points) > a / 2 - 0.3);
  let h = (lot.row_heading_deg * Math.PI) / 180, phase = null, mid = null;
  for (const r of aisles) {
    for (let i = 1; i < r.points.length; i++) {
      const [p, q] = [r.points[i - 1], r.points[i]], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!mid || L > mid.L) mid = { L, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], h: Math.atan2(q[1] - p[1], q[0] - p[0]) };
    }
  }
  if (mid) h = mid.h;
  const [ux, uy] = [Math.cos(h), Math.sin(h)], [vx, vy] = [-uy, ux];
  const us = ring.map(([x, y]) => x * ux + y * uy), vs = ring.map(([x, y]) => x * vx + y * vy);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  phase = mid ? mid.at[0] * vx + mid.at[1] * vy : v0 + 0.6 + d + a / 2;
  const at = (u, v) => [u * ux + v * vx, u * uy + v * vy];
  for (let k = Math.floor((v0 - phase) / M) - 1; k <= Math.ceil((v1 - phase) / M); k++) {
    const c = phase + k * M;
    for (const [va, vb] of [[c + a / 2, c + a / 2 + d], [c + a / 2 + d, c + a / 2 + 2 * d]]) {
      for (let u = u0 + w; u < u1; u += w) {
        const p = at(u, va), q = at(u, vb);
        if (ok(p) && ok(q)) paint.ribbon([p, q], 0.12);
      }
    }
  }
}

// A low wall along one side of a polyline: top and both faces.
function wallGeometry(pts, offset, width, height) {
  const pos = [], idx = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)];
    const hd = Math.atan2(q[1] - p[1], q[0] - p[0]), nx = -Math.sin(hd), ny = Math.cos(hd);
    const [x, y] = pts[i];
    for (const [o, z] of [[offset + width / 2, 0], [offset + width / 2, height], [offset - width / 2, height], [offset - width / 2, 0]]) pos.push(x + nx * o, z, -(y + ny * o));
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i * 4, b = a + 4;
    for (let k = 0; k < 3; k++) idx.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Posts and a box beam for each gantry, with two sign panels hung on the beam.
function gantries(scene, list) {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const steel = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.45, metalness: 0.6 }), list.length * 3);
  const panels = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: PANEL, roughness: 0.6 }), list.length * 2);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const put = (mesh, i, x, y, z, yaw, sx, sy, sz) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, z, -y), q.setFromAxisAngle(up, yaw), new THREE.Vector3(sx, sy, sz)));
  list.forEach((g, i) => {
    const [ax, ay] = g.from, [bx, by] = g.to, L = Math.hypot(bx - ax, by - ay), yaw = Math.atan2(by - ay, bx - ax);
    const H = g.height_m;
    put(steel, i * 3, ax, ay, 0, yaw, 0.5, H + 0.5, 0.5);
    put(steel, i * 3 + 1, bx, by, 0, yaw, 0.5, H + 0.5, 0.5);
    put(steel, i * 3 + 2, (ax + bx) / 2, (ay + by) / 2, H, yaw, L, 0.9, 0.7);
    for (const k of [0, 1]) {
      const t = 0.3 + k * 0.4;
      put(panels, i * 2 + k, ax + (bx - ax) * t, ay + (by - ay) * t, H - 1.2, yaw, Math.min(5.5, L * 0.28), 2.4, 0.2);
    }
  });
  for (const mesh of [steel, panels]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
}

export function buildGroundDetail(scene, site, plaza) {
  const grass = new FlatBuilder(), lots = new FlatBuilder(), channel = new FlatBuilder(), paint = new FlatBuilder();
  for (const g of site.grass || []) grass.polygon(g.outline, { owner: g.id });
  for (const lot of site.car_parks || []) carPark(lot, lots, paint, site.roads);
  for (const c of site.channels || []) {
    channel.ribbon(c.points, c.width_m, { owner: c.id });
    const side = c.wall_side === 'right' ? -1 : 1;
    const wall = new THREE.Mesh(wallGeometry(c.points, side * (c.width_m / 2 + 0.2), 0.4, c.wall_height_m), new THREE.MeshStandardMaterial({ color: WALL, roughness: 0.9, side: THREE.DoubleSide }));
    wall.castShadow = wall.receiveShadow = true;
    scene.add(wall);
  }
  laneStripes(paint, plaza.booths);
  if (grass.idx.length) {
    // above the backdrop picture; the ponds the grass surrounds are drawn again on top of it
    scene.add(grass.build(flatMaterial(GROUND.grass, 4, { map: grainTexture({ seed: 21, amount: 0.16 }) }), { renderOrder: 5.2, uvScale: 9 }));
    const ponds = new FlatBuilder(), hit = (a) => a.outline.some(([x, y]) => site.grass.some((g) => inside(x, y, g.outline)));
    for (const a of site.areas.filter((a) => a.kind === 'water' && hit(a))) ponds.polygon(a.outline, { owner: a.id });
    if (ponds.idx.length) scene.add(ponds.build(flatMaterial(GROUND.water, 5, { roughness: 0.25, metalness: 0.1 }), { renderOrder: 5.3 }));
  }
  if (lots.idx.length) scene.add(lots.build(flatMaterial(LOT, 6, { map: grainTexture({ seed: 5, amount: 0.08 }) }), { renderOrder: 6.5, uvScale: 5 }));
  if (channel.idx.length) scene.add(channel.build(flatMaterial(CHANNEL, 6), { renderOrder: 6.6 }));
  if (paint.idx.length) scene.add(paint.build(flatMaterial(PAINT, 10, { emissive: '#ffffff', emissiveIntensity: 0.03 }), { renderOrder: 12.1 }));
  if (site.gantries?.length) gantries(scene, site.gantries);
  return { counts: { grass: (site.grass || []).length, lots: (site.car_parks || []).length, gantries: (site.gantries || []).length } };
}
