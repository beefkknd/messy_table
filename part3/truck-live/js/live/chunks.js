// Pieces of the coast, each one stretch of road with the land and sea floor either side, as one mesh with one material
// (ground, road, guardrail beam and posts told apart by an attribute). Near pieces are 64 m with 2 m rows; far pieces
// 256 m with 8 m rows. A near piece also carries where each vertex would sit in the far piece, and the vertex shader
// slides between the two with distance along the road (as in CDLOD, Strugar 2009), so swapping one for the other is
// invisible. Buffers are allocated once per piece and refilled when the piece is reused.
import * as THREE from 'three';
import { NCOL, rowParams, rowColumns } from './profile.js';
import { placeAt } from './road.js';

export const ROWS = 33;
export const FINE = { len: 64, step: 2, fine: true };
export const COARSE = { len: 256, step: 8, fine: false };
export const S_WRAP = 16384; // s in the shader is s mod S_WRAP: wider than everything kept ahead plus behind (6.1 + 4.6 km)
const BEAM_H = [0.79, 0.735, 0.69, 0.635, 0.58, 0.535, 0.48];
const BEAM_IN = [0.03, 0, 0.03, 0.065, 0.03, 0, 0.03];
const BEAM_TILT = [0.6, 0, -0.5, 0, 0.5, 0, -0.6];
const NB = BEAM_H.length + 2;
const MAXV = ROWS * NCOL + ROWS * NB + ROWS * 20;
const MAXI = (ROWS - 1) * (NCOL - 1) * 6 + (ROWS - 1) * (BEAM_H.length) * 6 + ROWS * 30;
export const KIND = { ground: 0, beam: 1, post: 2 };

export function createChunk(material) {
  const g = new THREE.BufferGeometry();
  const attr = (name, size) => {
    const a = new THREE.BufferAttribute(new Float32Array(MAXV * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, a);
    return a;
  };
  attr('position', 3); attr('normal', 3); attr('aMorph', 3); attr('aMorphN', 3); attr('aSD', 2); attr('aInfo', 4);
  const index = new THREE.BufferAttribute(new Uint16Array(MAXI), 1);
  index.setUsage(THREE.DynamicDrawUsage);
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere();
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.visible = false;
  return { mesh, s0: NaN, lod: null, ox: 0, oz: 0, ready: false };
}

// scratch, reused for every build
const rows = new Map();
const P = {}, fr = {}, tmp = [0, 0, 0];
const D = new Float64Array(NCOL), Y = new Float64Array(NCOL), K = new Float32Array(NCOL);

function rowPoints(road, s, ox, oz) {
  const pts = new Float64Array(NCOL * 3);
  rowParams(road, s, P);
  rowColumns(P, D, Y, K);
  road.frame(s, fr);
  for (let c = 0; c < NCOL; c++) {
    placeAt(fr, D[c], Y[c], tmp);
    pts[c * 3] = tmp[0] - ox;
    pts[c * 3 + 1] = tmp[1];
    pts[c * 3 + 2] = tmp[2] - oz;
  }
  return { pts, d: Float64Array.from(D), k: Float32Array.from(K), pave: P.pave, turn: P.turn, guard: P.guard, E: P.E, bank: P.bank,
    nx: fr.nx, nz: fr.nz, fx: Math.cos(fr.psi), fz: -Math.sin(fr.psi), s };
}

// normals of row r from rows r - k and r + k (central differences, so neighbours agree on shared rows)
function rowNormals(prev, row, next) {
  const n = new Float32Array(NCOL * 3), a = row.pts;
  for (let c = 0; c < NCOL; c++) {
    const i = c * 3, l = Math.max(0, c - 1) * 3, r = Math.min(NCOL - 1, c + 1) * 3;
    const tsx = next.pts[i] - prev.pts[i], tsy = next.pts[i + 1] - prev.pts[i + 1], tsz = next.pts[i + 2] - prev.pts[i + 2];
    const tdx = a[r] - a[l], tdy = a[r + 1] - a[l + 1], tdz = a[r + 2] - a[l + 2];
    let nx = tdy * tsz - tdz * tsy, ny = tdz * tsx - tdx * tsz, nz = tdx * tsy - tdy * tsx;
    const len = Math.hypot(nx, ny, nz) || 1;
    n[i] = nx / len; n[i + 1] = ny / len; n[i + 2] = nz / len;
  }
  return n;
}

export function buildChunk(chunk, road, s0, lod) {
  const { step } = lod;
  const o = road.frame(s0, {});
  const ox = o.x, oz = o.z;
  rows.clear();
  const row = (r) => {
    if (!rows.has(r)) rows.set(r, rowPoints(road, s0 + r * step, ox, oz));
    return rows.get(r);
  };
  const g = chunk.mesh.geometry, A = g.attributes;
  const pos = A.position.array, nor = A.normal.array, mp = A.aMorph.array, mn = A.aMorphN.array, sd = A.aSD.array, info = A.aInfo.array;
  const idx = g.index.array;
  const sBase = Math.floor(s0 / S_WRAP) * S_WRAP;
  // the far piece's normals at its own rows (every 4th row of a near piece), from rows 4 apart
  const coarseN = new Map();
  if (lod.fine) for (let r = 0; r < ROWS; r += 4) coarseN.set(r, rowNormals(row(r - 4), row(r), row(r + 4)));
  let v = 0;
  for (let r = 0; r < ROWS; r++) {
    const R = row(r), n = rowNormals(row(r - 1), R, row(r + 1));
    const r0 = r - (r % 4), f = (r % 4) / 4;
    for (let c = 0; c < NCOL; c++, v++) {
      const i = c * 3, j = v * 3;
      pos[j] = R.pts[i]; pos[j + 1] = R.pts[i + 1]; pos[j + 2] = R.pts[i + 2];
      nor[j] = n[i]; nor[j + 1] = n[i + 1]; nor[j + 2] = n[i + 2];
      if (lod.fine) {
        const a = row(r0), b = f ? row(r0 + 4) : a, na = coarseN.get(r0), nb = f ? coarseN.get(r0 + 4) : na;
        for (let k = 0; k < 3; k++) {
          mp[j + k] = a.pts[i + k] + (b.pts[i + k] - a.pts[i + k]) * f;
          mn[j + k] = na[i + k] + (nb[i + k] - na[i + k]) * f;
        }
      } else {
        mp[j] = pos[j]; mp[j + 1] = pos[j + 1]; mp[j + 2] = pos[j + 2];
        mn[j] = nor[j]; mn[j + 1] = nor[j + 1]; mn[j + 2] = nor[j + 2];
      }
      sd[v * 2] = R.s - sBase;
      sd[v * 2 + 1] = R.d[c];
      info[v * 4] = KIND.ground; info[v * 4 + 1] = R.pave; info[v * 4 + 2] = R.turn; info[v * 4 + 3] = R.k[c];
    }
  }
  let t = 0;
  for (let r = 0; r < ROWS - 1; r++) {
    for (let c = 0; c < NCOL - 1; c++) {
      const a = r * NCOL + c, b = a + 1, d = a + NCOL, e = d + 1;
      idx[t++] = a; idx[t++] = b; idx[t++] = d;
      idx[t++] = b; idx[t++] = e; idx[t++] = d;
    }
  }
  if (lod.fine) ({ v, t } = guardrail(row, pos, nor, mp, mn, sd, info, idx, v, t, sBase));
  g.setDrawRange(0, t);
  for (const name of ['position', 'normal', 'aMorph', 'aMorphN', 'aSD', 'aInfo']) {
    const a = A[name];
    a.clearUpdateRanges();
    a.addUpdateRange(0, v * a.itemSize);
    a.needsUpdate = true;
  }
  g.index.clearUpdateRanges();
  g.index.addUpdateRange(0, t);
  g.index.needsUpdate = true;
  // bounds from the vertices in use (the buffers hold stale data past v)
  const box = new THREE.Box3().setFromArray(pos.subarray(0, v * 3));
  box.getBoundingSphere(g.boundingSphere);
  Object.assign(chunk, { s0, lod, ox, oz, ready: true });
  rows.clear();
  return chunk;
}

// W-beam guardrail on the sea side: a corrugated front facing the road, a flat back, posts every row; at its ends the
// beam turns down into the ground
function guardrail(row, pos, nor, mp, mn, sd, info, idx, v, t, sBase) {
  let beamK = 0; // the beam's own height fraction (0 top, 1 bottom), for its corrugation lines in the shader
  const put = (x, y, z, nx, ny, nz, s, d, kind, R) => {
    const j = v * 3;
    pos[j] = mp[j] = x; pos[j + 1] = mp[j + 1] = y; pos[j + 2] = mp[j + 2] = z;
    nor[j] = mn[j] = nx; nor[j + 1] = mn[j + 1] = ny; nor[j + 2] = mn[j + 2] = nz;
    sd[v * 2] = s - sBase; sd[v * 2 + 1] = d;
    info[v * 4] = kind; info[v * 4 + 1] = R.pave; info[v * 4 + 2] = R.turn; info[v * 4 + 3] = beamK;
    return v++;
  };
  const beamRows = [];
  for (let r = 0; r < ROWS; r++) {
    const R = row(r);
    const dg = R.pave + 0.55, yg = R.E + R.bank * R.pave - 0.045;
    const first = v, g = R.guard;
    const cc = centre(R);
    for (let k = 0; k < BEAM_H.length; k++) {
      const d = dg + BEAM_IN[k], y = yg + BEAM_H[k] * g, tl = BEAM_TILT[k];
      const nl = Math.hypot(1, tl);
      beamK = k / (BEAM_H.length - 1);
      put(cc[0] + R.nx * d, y, cc[2] + R.nz * d, -R.nx / nl, tl / nl, -R.nz / nl, R.s, d, 1, R);
    }
    for (const h of [BEAM_H[0], BEAM_H.at(-1)]) {
      const d = dg + 0.09;
      beamK = h === BEAM_H[0] ? 0 : 1;
      put(cc[0] + R.nx * d, yg + h * g, cc[2] + R.nz * d, R.nx, 0, R.nz, R.s, d, 1, R);
    }
    beamRows.push({ first, g });
  }
  for (let r = 0; r < ROWS - 1; r++) {
    const A = beamRows[r], B = beamRows[r + 1];
    if (A.g <= 0.001 && B.g <= 0.001) continue;
    for (let k = 0; k < BEAM_H.length - 1; k++) quad(A.first + k, A.first + k + 1, B.first + k, B.first + k + 1, true);
    const a = A.first + BEAM_H.length, b = B.first + BEAM_H.length;
    quad(a, a + 1, b, b + 1, false);
  }
  // posts: a box behind the beam
  for (let r = 0; r < ROWS; r++) {
    const R = row(r);
    if (R.guard < 0.95) continue;
    const cc = centre(R), dg = R.pave + 0.55 + 0.17, yg = R.E + R.bank * R.pave - 0.06;
    const hx = 0.075, hd = 0.08, top = yg + 0.72;
    const px = cc[0] + R.nx * dg, pz = cc[2] + R.nz * dg;
    const f = [R.fx, 0, R.fz], n = [R.nx, 0, R.nz];
    const corner = (a, b, y) => [px + f[0] * a + n[0] * b, y, pz + f[2] * a + n[2] * b];
    const faces = [
      [[-hx, -hd], [hx, -hd], [-n[0], 0, -n[2]]], [[hx, hd], [-hx, hd], n], [[hx, -hd], [hx, hd], f], [[-hx, hd], [-hx, -hd], [-f[0], 0, -f[2]]],
    ];
    for (const [[a0, b0], [a1, b1], nn] of faces) {
      const p0 = corner(a0, b0, yg - 0.2), p1 = corner(a1, b1, yg - 0.2), p2 = corner(a0, b0, top), p3 = corner(a1, b1, top);
      const i0 = put(...p0, ...nn, R.s, dg, 2, R), i1 = put(...p1, ...nn, R.s, dg, 2, R);
      const i2 = put(...p2, ...nn, R.s, dg, 2, R), i3 = put(...p3, ...nn, R.s, dg, 2, R);
      idx[t++] = i0; idx[t++] = i2; idx[t++] = i1;
      idx[t++] = i1; idx[t++] = i2; idx[t++] = i3;
    }
    const q = [corner(-hx, -hd, top), corner(hx, -hd, top), corner(-hx, hd, top), corner(hx, hd, top)].map((p) => put(...p, 0, 1, 0, R.s, dg, 2, R));
    idx[t++] = q[0]; idx[t++] = q[2]; idx[t++] = q[1];
    idx[t++] = q[1]; idx[t++] = q[2]; idx[t++] = q[3];
  }
  return { v, t };

  function quad(a0, a1, b0, b1, front) {
    if (front) { idx[t++] = a0; idx[t++] = b0; idx[t++] = a1; idx[t++] = a1; idx[t++] = b0; idx[t++] = b1; }
    else { idx[t++] = a0; idx[t++] = a1; idx[t++] = b0; idx[t++] = a1; idx[t++] = b1; idx[t++] = b0; }
  }
}

// the row's centreline point (relative to the piece), from its d = 0 column
function centre(R) {
  const i = R.d.indexOf(0) * 3;
  return [R.pts[i], R.pts[i + 1], R.pts[i + 2]];
}
