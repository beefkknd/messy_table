// The lab as a room for the breakout: a white cyclorama studio around the parked truck (coved walls with panel joints,
// a marked floor, light panels, a navy sectional door ahead), pre-broken into ~1500 rigid pieces that all draw as one
// mesh with one material. Each vertex carries its piece's pivot and a scripted ballistic motion (release time, velocity
// with drag, spin, life), evaluated in the vertex shader from one clock uniform: no physics, nothing per frame on the CPU,
// and any moment can be scrubbed. The same motion is mirrored in JS (pieceAt) for the checks.
// Coordinates are the lab's: x forward, y up, z right, the parked truck's model origin at 0; the floor tiles follow the
// road under them (tilePose), so the truck's wheels and the floor always agree.
import * as THREE from 'three';
import { AO_GLSL } from '../look-ao.js';
import { voronoiRect, centroid, seedsToward, createSolids } from './shatter.js';
import { rng } from './noise.js';

export const ROOM = { x0: -30, x1: 16, z0: -8.8, z1: 27, h: 14, wall: 0.25, door: { z0: -6, z1: 6, h: 7 } };
const ROW_Y = [-0.8, 2.7, 6.2, 9.7, ROOM.h + 0.3]; // wall panel rows (the lowest is buried under the floor's edge)
const COL = 2.4; // wall panel width
const G = 9.8;
export const KIND = { floor: 0, wall: 1, ceiling: 2, door: 3, light: 4, hazard: 5, leak: 6, dark: 7 };
const IMPACT = [ROOM.x1, 1.0, 0]; // where the bumper meets the door (lab coordinates)

const lin = (hex) => new THREE.Color(hex).toArray();
const COLOR = {
  floor: lin('#cfd3d8'), wall: lin('#eef0f2'), ceiling: lin('#6b727c'), door: lin('#1e2f5e'), light: lin('#d9dde2'),
  hazard: lin('#e3a72b'), leak: lin('#fff1d6'), dark: lin('#2a2f37'), back: lin('#9aa1aa'),
};

// opts: tilePose(x, z) -> { p, q } road surface pose at (x, z); surf(x, z) -> floor height; ground(x, z) -> terrain height;
// after(tr) -> { bumper, rear, cam } lab x of the truck's bumper and trailer rear and of the camera, tr s after impact;
// vImpact: truck speed at impact (m/s)
export function createLabRoom(opts) {
  const { tilePose, surf, ground, after, vImpact } = opts;
  const rnd = rng(20261208);
  const solids = createSolids({ color: 3, aPivot: 4, aMove: 4, aSpin: 4, aInfo: 4, aUV: 2 });
  const pieces = [];
  let cur = null;
  // a piece: pivot c, release tr0 (s after impact), velocity v, spin axis and rate, life, horizontal drag
  let tag = '';
  function piece(c, { t0, v, axis, rate, life, drag = 0.25, group = 0 }) {
    const a = new THREE.Vector3(...axis).normalize();
    cur = { c, t0, v, axis: a.toArray(), rate, life, drag, group, r: 0, tag };
    pieces.push(cur);
    return cur;
  }
  // vertex attributes for the current piece: kind and surface coordinates (u, v metres) per vertex
  const ex = (kind, uv, core = 0, color = COLOR[Object.keys(KIND)[kind]]) => ({
    color, aPivot: [...cur.c, cur.life], aMove: [...cur.v, cur.t0], aSpin: [...cur.axis, cur.rate], aInfo: [kind, cur.group, core, cur.drag], aUV: uv,
  });
  const vadd = (o, u, s) => [o[0] + u[0] * s, o[1] + u[1] * s, o[2] + u[2] * s];
  function grow(p) { // piece radius from its pivot (for the checks)
    cur.r = Math.max(cur.r, Math.hypot(p[0] - cur.c[0], p[1] - cur.c[1], p[2] - cur.c[2]));
  }
  // a flat solid on a wall: outline poly (metres in the u, v plane at o), depth into the wall; uv0 the wall coordinates of o
  function slab(o, u, v, poly, depth, kind, uv0, { core = false, faceKind = kind } = {}) {
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const [x, y] of poly) for (const z of [0, -depth]) grow([o[0] + u[0] * x + v[0] * y + n[0] * z, o[1] + u[1] * x + v[1] * y + n[1] * z, o[2] + u[2] * x + v[2] * y + n[2] * z]);
    solids.prism(o, u, v, poly, depth, (face, x, y) => {
      const uv = [uv0[0] + x, uv0[1] + y];
      if (face === 'front') return ex(faceKind, uv);
      if (face === 'back') return ex(kind, uv, 0, COLOR.back);
      return ex(kind, uv, core ? 1 : 0, core ? COLOR.back : undefined);
    });
  }
  const rect = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
  const centreOf = (o, u, v, poly, depth) => {
    const [cx, cy] = centroid(poly), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return vadd(vadd(vadd(o, u, cx), v, cy), n, -depth / 2);
  };
  const dist = (p) => Math.hypot(p[0] - IMPACT[0], p[1] - IMPACT[1], p[2] - IMPACT[2]);
  const randAxis = () => [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
  const lightGroup = (x) => Math.min(3, Math.max(0, Math.floor(((x - ROOM.x0) / (ROOM.x1 - ROOM.x0)) * 4)));
  // when the trailer's rear and the camera pass lab x (s after impact)
  const passTime = (key, x) => { for (let t = 0; t < 12; t += 0.02) if (after(t)[key] >= x) return t; return 12; };

  // ---- the door: ten navy sections, shattered toward where the bumper strikes ----
  const D = ROOM.door, dW = D.z1 - D.z0, sec = (D.h - 0.025) / 10;
  tag = 'door';
  for (let k = 0; k < 10; k++) {
    const y0 = surf(ROOM.x1, 0) + 0.035 + k * sec;
    const n = k < 3 ? 22 : k < 6 ? 14 : 8;
    const shards = voronoiRect(dW, sec, seedsToward(dW, sec, n, -D.z0 + IMPACT[2], IMPACT[1] - y0, 2.2, rnd));
    const o = [ROOM.x1, y0, D.z0], u = [0, 0, 1], v = [0, 1, 0];
    for (const poly of shards) {
      const c = centreOf(o, u, v, poly, 0.08), r = dist(c), dz = c[2] - IMPACT[2], dy = c[1] - IMPACT[1], l = Math.hypot(dz, dy) || 1;
      const side = (2 + 9 / (1 + r)) * (0.7 + 0.6 * rnd());
      // shards in the truck's way clear its path: outward fast, and far ahead of it
      const inPath = Math.abs(c[2]) < 1.8 && c[1] < 4.6;
      piece(c, { t0: r / 90, v: [vImpact * (1.15 + 0.6 * rnd()) + 3 + (inPath ? 6 : 0), (dy / l) * side + 1.5 + 2.5 * rnd(), (dz / l) * side + (inPath ? Math.sign(dz || 1) * 5 : 0)],
        axis: randAxis(), rate: 3 + 11 * rnd(), life: 1.5 + 0.9 * rnd(), drag: 0.15 });
      slab(o, u, v, poly, 0.08, KIND.door, [0, y0 - surf(ROOM.x1, 0)], { core: true });
    }
  }
  // the hazard-striped frame round the door and the thin line of daylight under it
  tag = 'frame';
  for (const [z0, z1, y0, y1] of [[D.z0 - 0.4, D.z0, 0, D.h + 0.4], [D.z1, D.z1 + 0.4, 0, D.h + 0.4], [D.z0 - 0.4, D.z1 + 0.4, D.h, D.h + 0.4]]) {
    const parts = voronoiRect(z1 - z0, y1 - y0, seedsToward(z1 - z0, y1 - y0, 5, 0, 0, 3, rnd));
    const o = [ROOM.x1 - 0.06, y0, z0], u = [0, 0, 1], v = [0, 1, 0];
    for (const poly of parts) {
      const c = centreOf(o, u, v, poly, 0.06), r = dist(c);
      piece(c, { t0: 0.02 + r / 60, v: [6 + 5 * rnd(), 1 + 3 * rnd(), Math.sign(c[2]) * (2 + 3 * rnd())], axis: randAxis(), rate: 2 + 6 * rnd(), life: 2 + rnd(), drag: 0.2 });
      slab(o, u, v, poly, 0.06, KIND.hazard, [z0, y0], { core: true });
    }
  }
  piece([ROOM.x1 + 0.01, 0.012, 0], { t0: 0, v: [0, 0, 0], axis: [0, 1, 0], rate: 0, life: 0.02 });
  slab([ROOM.x1 + 0.02, surf(ROOM.x1, 0) - 0.01, D.z0], [0, 0, 1], [0, 1, 0], rect(dW, 0.045), 0.02, KIND.leak, [0, 0]);

  // ---- walls: front (round the door, shattered), sides and back (whole panels) ----
  tag = 'front';
  const W = ROOM.wall;
  // panel columns every COL from the door frame's right edge, rows as the other walls; the door and its frame cut out
  const front = [], fz0 = D.z0 - 0.4, fz1 = D.z1 + 0.4, fy = D.h + 0.4, e0 = fz1 - Math.ceil((fz1 - ROOM.z0 + W) / COL) * COL;
  for (let r = 0; r < 4; r++) {
    const ya = ROW_Y[r], yb = ROW_Y[r + 1];
    for (let z = e0; z < ROOM.z1 + W - 1e-3; z += COL) {
      const za = Math.max(z, ROOM.z0 - W), zb = Math.min(z + COL, ROOM.z1 + W);
      if (zb <= fz0 || za >= fz1 || ya >= fy) { front.push([za, zb, ya, yb]); continue; }
      if (za < fz0) front.push([za, fz0, ya, yb]);
      if (zb > fz1) front.push([fz1, zb, ya, yb]);
      if (yb > fy) front.push([Math.max(za, fz0), Math.min(zb, fz1), fy, yb]);
    }
  }
  for (const [z0, z1, y0, y1] of front) {
    const w = z1 - z0, h = y1 - y0, o = [ROOM.x1, y0, z0], u = [0, 0, 1], v = [0, 1, 0];
    const mid = [ROOM.x1, (y0 + y1) / 2, (z0 + z1) / 2], r = dist(mid);
    const n = Math.max(2, Math.round(9 / (1 + r / 8)));
    for (const poly of voronoiRect(w, h, seedsToward(w, h, n, IMPACT[2] - z0, IMPACT[1] - y0, 4, rnd))) {
      const c = centreOf(o, u, v, poly, W), rr = dist(c), dz = c[2] - IMPACT[2], dy = c[1] - IMPACT[1], l = Math.hypot(dz, dy) || 1;
      const push = 10 / (1 + rr / 5), over = Math.abs(c[2]) < 5.5; // over the door: thrown clear of the truck's path, ahead and aside
      piece(c, { t0: 0.03 + rr / 30 + 0.08 * rnd(), v: [2 + push * (0.8 + 0.5 * rnd()) + (over ? 9 : 0), (dy / l) * push * 0.3 + 0.5 + 2 * rnd(),
        (dz / l) * push * 0.5 + (over ? Math.sign(c[2] || 1) * (3 + 3 * rnd()) : 0)],
        axis: randAxis(), rate: 1 + 5 * rnd(), life: over ? 1.5 + 0.4 * rnd() : 2.2 + rnd(), drag: over ? 0.08 : 0.2 });
      slab(o, u, v, poly, W, KIND.wall, [z0 - e0, y0], { core: true });
    }
  }
  // side walls: inner faces at z0 (land, facing +z) and z1 (sea, facing -z); they lean out and fall, front first
  tag = 'side';
  const sideWall = (land) => {
    const zf = land ? ROOM.z0 : ROOM.z1, out = land ? -1 : 1;
    for (let r = 0; r < 4; r++) {
      for (let x = ROOM.x0 - W; x < ROOM.x1 + W - 1e-3; x += COL) {
        const xa = x, xb = Math.min(x + COL, ROOM.x1 + W), y0 = ROW_Y[r], y1 = ROW_Y[r + 1];
        const o = land ? [xa, y0, zf] : [xb, y0, zf], u = land ? [1, 0, 0] : [-1, 0, 0], v = [0, 1, 0], poly = rect(xb - xa, y1 - y0);
        const c = centreOf(o, u, v, poly, W);
        const t0 = 0.3 + (ROOM.x1 - c[0]) / 13 + (3 - r) * 0.12 + 0.3 * rnd();
        piece(c, { t0, v: [0.4 * (rnd() - 0.5), 0.3 * rnd(), out * (1.2 + 1.8 * rnd())], axis: [1, 0.15 * (rnd() - 0.5), 0], rate: out * (0.7 + 0.9 * rnd()),
          life: land ? 1.8 + 0.4 * rnd() : 3 + 0.6 * rnd(), drag: 0.1, group: lightGroup(c[0]) });
        const along = land ? xa - ROOM.x0 + W : ROOM.x1 + W - xb;
        slab(o, u, v, poly, W, KIND.wall, [along, y0]);
        if (r === 2 && Math.round(along / COL) % 3 === 1) wallLight(o, u, v, xb - xa, along);
      }
    }
  };
  // a light panel on the wall in front of the current wall piece (rides with it)
  function wallLight(o, u, v, w, along) {
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const lw = Math.min(2.0, w - 0.4), lo = [o[0] + u[0] * (w - lw) / 2 + n[0] * 0.06, 8.0, o[2] + u[2] * (w - lw) / 2 + n[2] * 0.06];
    slab(lo, u, v, rect(lw, 1.3), 0.06, KIND.ceiling, [along, 8], { faceKind: KIND.light });
  }
  sideWall(true);
  sideWall(false);
  // back wall: inner face at x0 facing +x; it goes last, falling back
  tag = 'back';
  for (let r = 0; r < 4; r++) {
    for (let z = ROOM.z1 + W; z > ROOM.z0 - W + 1e-3; z -= COL) {
      const za = Math.max(z - COL, ROOM.z0 - W), zb = z, y0 = ROW_Y[r], y1 = ROW_Y[r + 1];
      const o = [ROOM.x0, y0, zb], u = [0, 0, -1], v = [0, 1, 0], poly = rect(zb - za, y1 - y0), c = centreOf(o, u, v, poly, W);
      piece(c, { t0: 3.2 + (3 - r) * 0.1 + 0.4 * rnd(), v: [-(1 + 1.5 * rnd()), 0.3 * rnd(), 0.4 * (rnd() - 0.5)], axis: [0.1 * (rnd() - 0.5), 0, 1], rate: 0.7 + 0.8 * rnd(),
        life: 2.4 + 0.5 * rnd(), drag: 0.1, group: 0 });
      slab(o, u, v, poly, W, KIND.wall, [ROOM.z1 + W - zb, y0]);
      if (r === 2 && Math.round((ROOM.z1 + W - zb) / COL) % 3 === 1) wallLight(o, u, v, zb - za, ROOM.z1 + W - zb);
    }
  }

  // ---- coves: the curve from floor to wall along the land, sea and back walls ----
  tag = 'cove';
  const R = 1.0, NA = 10;
  function cove(p0, p1, inward, tr0, life, out, along0) { // along the wall from p0 to p1 (x, z at the wall face), curving into the room
    const ax = [p1[0] - p0[0], 0, p1[1] - p0[1]], L = Math.hypot(ax[0], ax[2]);
    const mid = [(p0[0] + p1[0]) / 2 + inward[0] * 0.3, surf((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2) + 0.3, (p0[1] + p1[1]) / 2 + inward[2] * 0.3];
    // ax x up points into the room, so a negative turn about ax rolls the cove's top outward with its wall
    piece(mid, { t0: tr0, v: [out[0], 0.2, out[2]], axis: ax, rate: -0.8 * (rnd() + 0.5), life, drag: 0.2,
      group: lightGroup(mid[0]) });
    const ring = (t) => {
      const x = p0[0] + (p1[0] - p0[0]) * t, z = p0[1] + (p1[1] - p0[1]) * t, y0 = surf(x, z) - 0.004;
      const pts = [], nrm = [];
      for (let k = 0; k <= NA; k++) {
        const th = (k / NA) * Math.PI / 2, w = R * (1 - Math.sin(th)), y = R * (1 - Math.cos(th));
        pts.push([x + inward[0] * w, y0 + y, z + inward[2] * w]);
        nrm.push([inward[0] * Math.sin(th), Math.cos(th), inward[2] * Math.sin(th)]);
      }
      pts.push([x, y0, z]); // the corner, for the solid's back
      return { pts, nrm };
    };
    const A = ring(0), B = ring(1), P = [], N = [], E = [];
    const e = (p, n, k, a) => { P.push(p); N.push(n); E.push(ex(k, [a, -1])); grow(p); };
    for (let k = 0; k < NA; k++) {
      for (const [p, n, a] of [[A.pts[k], A.nrm[k], 0], [B.pts[k], B.nrm[k], L], [B.pts[k + 1], B.nrm[k + 1], L], [A.pts[k], A.nrm[k], 0], [B.pts[k + 1], B.nrm[k + 1], L], [A.pts[k + 1], A.nrm[k + 1], 0]]) e(p, n, KIND.wall, along0 + a);
    }
    // end caps (fans from the corner) and the hidden back (wall side and floor side)
    for (const [S, sgn] of [[A, -1], [B, 1]]) {
      const n = [ax[0] / L * sgn, 0, ax[2] / L * sgn];
      for (let k = 0; k < NA; k++) {
        const tri = sgn > 0 ? [S.pts[NA + 1], S.pts[k + 1], S.pts[k]] : [S.pts[NA + 1], S.pts[k], S.pts[k + 1]];
        for (const p of tri) e(p, n, KIND.wall, along0 + 0.5);
      }
    }
    // correct the winding of the main surface when the wall runs the other way
    const nTest = [ax[1] * 0 - ax[2] * 1, 0, ax[0] * 1 - ax[1] * 0]; // ax x up
    const flip = nTest[0] * inward[0] + nTest[2] * inward[2] < 0;
    if (flip) for (let i = 0; i < NA * 6; i += 3) { [P[i + 1], P[i + 2]] = [P[i + 2], P[i + 1]]; [N[i + 1], N[i + 2]] = [N[i + 2], N[i + 1]]; }
    if (flip) for (let i = NA * 6; i < P.length; i += 3) { [P[i + 1], P[i + 2]] = [P[i + 2], P[i + 1]]; [N[i + 1], N[i + 2]] = [N[i + 2], N[i + 1]]; }
    solids.raw(P, N, E);
  }
  for (let x = ROOM.x0; x < ROOM.x1 - 1e-3; x += COL) {
    const xb = Math.min(x + COL, ROOM.x1), tr = 0.3 + (ROOM.x1 - x) / 13 + 0.2 * rnd();
    cove([x, ROOM.z0], [xb, ROOM.z0], [0, 0, 1], tr, 1.6, [0, 0, -1.5], x - ROOM.x0 + W);
    cove([xb, ROOM.z1], [x, ROOM.z1], [0, 0, -1], tr, 3, [0, 0, 1.5], ROOM.x1 + W - xb);
  }
  for (let z = ROOM.z0; z < ROOM.z1 - 1e-3; z += COL) {
    const zb = Math.min(z + COL, ROOM.z1);
    cove([ROOM.x0, zb], [ROOM.x0, z], [1, 0, 0], 3.2 + 0.4 * rnd(), 2.4, [-1.2, 0, 0], ROOM.z1 + W - zb);
  }

  // ---- ceiling: 3 m panels, each with a strip light; they drop in a wave from the door, but not on the camera's path ----
  tag = 'ceiling';
  const CT = 3, tCam = new Map();
  for (let x = ROOM.x0 - 0.3; x < ROOM.x1 + 0.3 - 1e-3; x += CT) {
    for (let z = ROOM.z0 - 0.3; z < ROOM.z1 + 0.3 - 1e-3; z += CT) {
      const xb = Math.min(x + CT, ROOM.x1 + 0.3), zb = Math.min(z + CT, ROOM.z1 + 0.3);
      const o = [x, ROOM.h, z], u = [1, 0, 0], v = [0, 0, 1], poly = rect(xb - x, zb - z), c = centreOf(o, u, v, poly, 0.2);
      let t0 = 0.15 + (ROOM.x1 - c[0]) / 12 + 0.3 * rnd();
      if (Math.abs(c[2]) < 7) {
        const key = Math.round(c[0]);
        if (!tCam.has(key)) tCam.set(key, passTime('cam', c[0] + 2));
        t0 = Math.max(t0, tCam.get(key) + 0.1);
      }
      piece(c, { t0, v: [0.6 * (rnd() - 0.5), -0.3 * rnd(), 0.6 * (rnd() - 0.5)], axis: randAxis(), rate: 0.4 + 1.6 * rnd(), life: 2.3, drag: 0.2, group: lightGroup(c[0]) });
      // the panel hangs from y = h (face down): o is its bottom face
      slab(o, u, v, poly, 0.2, KIND.ceiling, [x, z]);
      slab([x + 0.2, ROOM.h - 0.07, (z + zb) / 2 - 0.15], u, v, rect(xb - x - 0.4, 0.3), 0.07, KIND.dark, [x, z], { faceKind: KIND.light });
    }
  }

  // ---- floor: 2 m tiles laid on the road; they hop and drop in a wave toward the back, under the truck once it is past ----
  tag = 'floor';
  const FT = 2;
  for (let x = ROOM.x0 - 0.4; x < ROOM.x1 - 1e-3; x += FT) {
    for (let z = ROOM.z0 - 0.4; z < ROOM.z1 + 0.4 - 1e-3; z += FT) {
      const xb = Math.min(x + FT, ROOM.x1), zb = Math.min(z + FT, ROOM.z1 + 0.4), cx = (x + xb) / 2, cz = (z + zb) / 2;
      const { p, q } = tilePose(cx, cz);
      const U = new THREE.Vector3(0, 0, 1).applyQuaternion(q).toArray(), V = new THREE.Vector3(1, 0, 0).applyQuaternion(q).toArray();
      const Nn = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const top = [p.x + Nn.x * 0.005, p.y + Nn.y * 0.005, p.z + Nn.z * 0.005];
      const o = vadd(vadd(top, U, -(cz - z)), V, -(cx - x));
      const poly = rect(zb - z, xb - x), c = [p.x - Nn.x * 0.06, p.y - Nn.y * 0.06, p.z - Nn.z * 0.06];
      const drop = ground(cx, cz) < p.y - 1.5; // over the bluff and the slope: it falls away
      let t0 = 0.5 + (ROOM.x1 - cx) / 11 + 0.35 * rnd();
      if (Math.abs(cz) < 3.4) t0 = Math.max(t0, passTime('rear', cx + 1) + 0.15);
      piece(c, drop
        ? { t0, v: [0.6 * (rnd() - 0.5), 0.2 * rnd(), 0.6 * (rnd() - 0.5)], axis: [rnd() - 0.5, 0, rnd() - 0.5], rate: 0.5 + 1.5 * rnd(), life: 2.8, drag: 0.3 }
        : { t0, v: [rnd() - 0.5, 1.2 + 1.8 * rnd(), rnd() - 0.5], axis: [rnd() - 0.5, 0, rnd() - 0.5], rate: 1.5 + 3 * rnd(), life: 0.9 + 0.4 * rnd(), drag: 0.5 });
      slab(o, U, V, poly, 0.12, KIND.floor, [z, x]);
    }
  }

  // ---- one mesh ----
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(solids.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(solids.nor, 3));
  for (const [k, n] of Object.entries({ color: 3, aPivot: 4, aMove: 4, aSpin: 4, aInfo: 4, aUV: 2 })) geo.setAttribute(k, new THREE.Float32BufferAttribute(solids.extra[k], n));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((ROOM.x0 + ROOM.x1) / 2, ROOM.h / 2, (ROOM.z0 + ROOM.z1) / 2), 200);
  const uniforms = {
    uT: { value: -1 }, uStruck: { value: new THREE.Vector4() }, uLights: { value: new THREE.Vector4() }, uGlow: { value: 0 }, uTruckX: { value: 0 }, uShade: { value: 1 },
    uRes: { value: new THREE.Vector2(1, 1) }, uText: { value: textTexture() }, uDaylight: { value: 0 }, uLit: { value: 1 }, uClosed: { value: 0 }, uPour: { value: 0 },
  };
  const material = roomMaterial(uniforms, opts.shared);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  const group = new THREE.Group();
  group.add(mesh);

  // JS mirror of the vertex shader's motion: centre of piece i at story time tr (s after impact)
  function pieceAt(i, tr, out = new THREE.Vector3()) {
    const P = pieces[i], t = Math.max(0, tr - P.t0), k = P.drag, f = k > 0 ? (1 - Math.exp(-k * t)) / k : t;
    out.set(P.c[0] + P.v[0] * f, P.c[1] + P.v[1] * t - 0.5 * G * t * t, P.c[2] + P.v[2] * f);
    const scale = 1 - THREE.MathUtils.smoothstep(t, P.life - 0.5, P.life);
    return { p: out, r: P.r * scale, gone: t >= P.life, moving: tr > P.t0 };
  }
  return { group, mesh, material, uniforms, pieces, pieceAt, bounds: ROOM, count: pieces.length, vertices: solids.count };
}

// "BAY A" for the floor and the wall, in the page's own face
function textTexture() {
  const c = Object.assign(document.createElement('canvas'), { width: 1024, height: 256 });
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.font = '600 200px "IBM Plex Sans", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('BAY A', 512, 136);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

// The room's material: one MeshStandardMaterial patched for the pieces' motion, the floor's markings and the walls'
// joints, the lights (uLights per bank, uLit all of them), the daylight at the door (uDaylight), and the veil: until the
// room is revealed (uStruck) every surface shows exactly the page's pale backdrop (its CSS gradient, inverted through the
// Neutral tone map), with the truck's shadow and contact shade on the floor as the lab draws them.
function roomMaterial(uniforms, shared) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { uAoA: shared.uAoA, uAoB: shared.uAoB, uAoMin: shared.uAoMin, uAoSize: shared.uAoSize, uShell: shared.uShell });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aPivot, aMove, aSpin, aInfo; attribute vec2 aUV; uniform float uT;
        varying vec3 vLab; varying vec4 vInfo; varying vec2 vUV;
        mat3 rotAxis(vec3 a, float t) { float c = cos(t), s = sin(t), k = 1. - c;
          return mat3(c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
                      a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
                      a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k); }`)
      .replace('#include <beginnormal_vertex>', `
        float tt = max(uT - aMove.w, 0.);
        mat3 R = rotAxis(aSpin.xyz, aSpin.w * tt);
        vec3 objectNormal = R * normal;
        #ifdef USE_TANGENT
        vec3 objectTangent = vec3(tangent.xyz);
        #endif`)
      .replace('#include <begin_vertex>', `
        float kd = aInfo.w, fd = kd > 0. ? (1. - exp(-kd * tt)) / kd : tt;
        vec3 off = vec3(aMove.x * fd, aMove.y * tt - ${(G / 2).toFixed(2)} * tt * tt, aMove.z * fd);
        float sc = 1. - smoothstep(aPivot.w - .5, aPivot.w, tt);
        // a tremor just before a piece lets go (not the door: it goes at once)
        float pre = smoothstep(aMove.w - .35, aMove.w, uT) * step(uT, aMove.w) * step(.2, aMove.w);
        off += pre * .012 * vec3(sin(uT * 71. + aPivot.x * 13.), sin(uT * 53. + aPivot.z * 7.), sin(uT * 61. + aPivot.y * 5.));
        // intact pieces keep their exact vertices: neighbouring shards then share edges bit for bit (no hairline cracks)
        vec3 transformed = tt > 0. ? aPivot.xyz + off + R * (position - aPivot.xyz) * sc : position + off;
        vLab = position; vInfo = aInfo; vUV = aUV;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${AO_GLSL}
        uniform float uGlow, uTruckX, uShade, uShell, uDaylight, uLit, uClosed, uPour; uniform vec4 uLights, uStruck; uniform vec2 uRes; uniform sampler2D uText;
        varying vec3 vLab; varying vec4 vInfo; varying vec2 vUV;
        float aa(float d, float w) { float f = fwidth(d) * .8 + 1e-4; return 1. - smoothstep(w - f, w + f, abs(d)); }
        float box2(vec2 p, vec2 a, vec2 b) { vec2 f = fwidth(p) * .8; vec2 i = smoothstep(a - f, a + f, p) * (1. - smoothstep(b - f, b + f, p)); return i.x * i.y; }
        // the page's backdrop: radial-gradient(ellipse at 50% 60%, #f6f9fc, #e4eaf1 70%, #dfe5ec) (farthest-corner ellipse)
        vec3 backdrop() {
          vec2 q = vec2(gl_FragCoord.x / uRes.x, 1. - gl_FragCoord.y / uRes.y) - vec2(.5, .6);
          float g = length(q / vec2(.5 * 1.8028, .4 * 1.8028));
          vec3 c = mix(vec3(246., 249., 252.), vec3(228., 234., 241.), clamp(g / .7, 0., 1.));
          return mix(c, vec3(223., 229., 236.), clamp((g - .7) / .3, 0., 1.)) / 255.;
        }
        vec3 srgbToLin(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
        // what the Neutral tone map (three.js NeutralToneMapping) needs as input to give c (bright colours, exposure 1)
        vec3 invNeutral(vec3 o) {
          float np = max(o.r, max(o.g, o.b)), d = .24;
          vec3 c = o;
          if (np >= .76) { float p = d * d / (1. - np) - d + .76; float g = 1. - 1. / (.15 * (p - np) + 1.); c = (o - g * np) / (1. - g) * p / np; }
          return c + .04;
        }`)
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>')
      .replace('#include <color_fragment>', `#include <color_fragment>
        int kind = int(vInfo.x + .5);
        float core = vInfo.z, rough = .62, emis = 0.;
        vec3 emisC = vec3(0.);
        if (core > .5) { rough = .9; }
        else if (kind == 0) {          // floor: grey epoxy, gold bay lines, the hatched zone at the door, BAY A
          vec2 p = vLab.xz;
          float gold = 0., white = 0., dark = 0.;
          gold += box2(p, vec2(-19.75, -2.33), vec2(7.05, 2.33)) * (1. - box2(p, vec2(-19.6, -2.18), vec2(6.9, 2.18)));
          gold += aa(p.y - 6.8, .06) * step(p.x, 12.4) + aa(p.y + 7.0, .06) * step(p.x, 12.4);
          gold += aa(p.y, .06) * step(7.9, p.x) * step(p.x, 12.0) * step(.45, fract((p.x - 7.9) / 1.2));
          float hz = box2(p, vec2(12.6, -6.), vec2(16., 6.));
          float st = step(.5, fract((p.x + p.y) / 1.1));
          gold += hz * st; dark += hz * (1. - st);
          vec2 tq = vec2((-p.y + 2.) / 4., (p.x - 8.1) / 1.0);
          if (tq.x > 0. && tq.x < 1. && tq.y > 0. && tq.y < 1.) white += texture2D(uText, vec2(tq.x, 1. - tq.y)).a;
          // the tiles' joints, faint
          vec2 j = abs(fract((p + vec2(30.4, 9.2)) / 2.) - .5);
          float joint = aa(.5 - max(j.x, j.y), .004);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85, .55, .08), clamp(gold, 0., 1.) * .9);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .035, .045), clamp(dark, 0., 1.) * .9);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .88, .9), clamp(white, 0., 1.) * .85);
          diffuseColor.rgb *= 1. - .35 * joint;
          diffuseColor.rgb *= mix(1., .84, smoothstep(12., 30., length((p - vec2(-6., 2.)) * vec2(.7, 1.))));
          rough = .38;
        } else if (kind == 1) {        // cyclorama panels: hairline joints, a thin gold rail at 1.1 m, BAY A on the land wall
          float jx = aa(fract(vUV.x / ${COL.toFixed(1)} + .5) - .5, .007 / ${COL.toFixed(1)});
          float jy = aa(vUV.y - 2.7, .009) + aa(vUV.y - 6.2, .009) + aa(vUV.y - 9.7, .009);
          diffuseColor.rgb *= 1. - .42 * clamp(jx + jy, 0., 1.);
          diffuseColor.rgb *= mix(1., .86, smoothstep(3., ${ROOM.h}., vLab.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85, .55, .08), aa(vUV.y - 1.1, .03) * .85);
          if (vLab.z < ${ROOM.z0 + 0.01}) {
            vec2 tq = vec2((vUV.x - 14.) / 9., (vUV.y - 4.2) / 2.25);
            if (tq.x > 0. && tq.x < 1. && tq.y > 0. && tq.y < 1.) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012, .03, .1), texture2D(uText, vec2(tq.x, tq.y)).a * .92);
          }
        } else if (kind == 2) {        // ceiling
          rough = .8;
        } else if (kind == 3) {        // door: navy sections with ribs, a row of small windows with the day behind them
          float sy = vUV.y / ${((ROOM.door.h - 0.025) / 10).toFixed(4)};
          float rib = aa(fract(sy) - .5, .03) * .5 + aa(fract(sy + .5) - .5, .015) * .35;
          diffuseColor.rgb *= 1. - .45 * rib;
          float win = box2(vec2(fract((vUV.x - .5) / 1.5), sy), vec2(.12, 6.2), vec2(.88, 6.75)) * step(vUV.x, 11.6) * step(.4, vUV.x);
          emis = win; emisC = vec3(1., .7, .4) * 1.3;
          rough = .45;
        } else if (kind == 4) {        // light panels: off grey, on bright
          float on = vInfo.y < .5 ? uLights.x : vInfo.y < 1.5 ? uLights.y : vInfo.y < 2.5 ? uLights.z : uLights.w;
          emis = on; emisC = vec3(1., .99, .96) * 14.;
          rough = .3;
        } else if (kind == 5) {        // hazard stripes on the door frame
          float st = step(.5, fract((vUV.x + vUV.y) / .5));
          diffuseColor.rgb = mix(vec3(.03, .035, .045), diffuseColor.rgb, st);
        } else if (kind == 6) {        // daylight under the door
          emis = 1.; emisC = vec3(1., .7, .4) * 7.;
        }
        // each bank of lights shows its own quarter of the room as it strikes (soft between banks), back to front
        float gq = clamp((vLab.x - ${ROOM.x0.toFixed(1)}) / ${((ROOM.x1 - ROOM.x0) / 4).toFixed(3)} - .5, 0., 3.);
        vec4 gw = vec4(max(0., 1. - abs(gq)), max(0., 1. - abs(gq - 1.)), max(0., 1. - abs(gq - 2.)), max(0., 1. - abs(gq - 3.)));
        float struck = dot(uStruck, gw), lit = dot(uLights, gw);
        float glow = uGlow * lit * (kind == 1 || kind == 0 ? .16 : kind == 2 ? .1 : 0.);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance = emisC * emis + diffuseColor.rgb * glow;`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        // the truck's contact shade on the floor (as look-ao.js groundShade, following the truck while it is on the floor)
        float shade = 0.;
        if (kind == 0 && uShade > 0.) {
          float ao = 0.;
          for (int k = 0; k < 4; k++) {
            vec2 o = vec2(k == 0 || k == 3 ? .15 : -.15, k < 2 ? .15 : -.15);
            vec3 pp = vec3(vLab.x - uTruckX + o.x, .06, vLab.z + o.y);
            ao += .25 * mix(aoFrom(aoFetch(uAoB, pp), vec3(0., 1., 0.)), aoFrom(aoFetch(uAoA, pp), vec3(0., 1., 0.)), uShell);
          }
          shade = smoothstep(.06, .8, 1. - ao) * .42 * uShade;
        }
        gl_FragColor.rgb *= 1. - shade;
        // as banks go out, the room under a dark bank is darker than the average the lights give (uLit: banks on, 0..1)
        if (kind <= 2 || kind == 5) gl_FragColor.rgb *= mix(1., clamp((.12 + lit) / (.12 + uLit), 0., 2.5), .75);
        // daylight from outside the door: a hot line on the floor at the gap under it, a warm wash and the windows' glow
        if (kind == 0 && uDaylight > 0.) {
          float dx = ${ROOM.x1.toFixed(1)} - vLab.x, wz = 6. + dx * .35;
          float inDoor = smoothstep(wz + .8, wz - .8, abs(vLab.z));
          float win = exp(-pow((dx - 5.) / 2.4, 2.)) * smoothstep(wz + 1.2, wz - 1.2, abs(vLab.z)) * (.55 + .45 * smoothstep(.2, .5, abs(fract((vLab.z + 5.5) / 1.5) - .5)));
          gl_FragColor.rgb += vec3(1., .7, .42) * (exp(-dx / .3) * 1.2 * inDoor + exp(-dx / 3.5) * .22 * inDoor + win * .05) * uDaylight;
        }
        // the room just broken open: the day comes in through the door, the far end stays dim until the walls fall
        if (uClosed > 0. && kind != 6) gl_FragColor.rgb *= mix(1., .08 + .92 * exp(-(${ROOM.x1.toFixed(1)} - vLab.x) / 7.), uClosed);
        // and pours in across the floor, gold, through the hole the truck made
        if (uPour > 0. && kind == 0) {
          float dx = ${ROOM.x1.toFixed(1)} - vLab.x, wz = 6.5 + dx * .45;
          float streak = .75 + .25 * sin(vLab.z * 2.1 + dx * .3) * sin(vLab.z * 5.3);
          gl_FragColor.rgb += vec3(1., .66, .32) * exp(-dx / 6.) * smoothstep(wz + 2., wz - 2., abs(vLab.z)) * streak * (.25 + .75 * getShadowMask()) * uPour;
        }
        float veil = 1. - struck;
        if (veil > 0.) {
          vec3 b = backdrop();
          if (kind == 0) b *= (1. - .14 * (1. - getShadowMask())) * (1. - shade);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, invNeutral(srgbToLin(b)), veil);
        }`);
  };
  m.customProgramCacheKey = () => 'lab-room';
  return m;
}
