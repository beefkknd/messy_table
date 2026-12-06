// The inspection plaza: lane surfaces and markings, booths with island, cabin, stop/go light and barrier,
// a canopy row over each booth line, lane signals, and light masts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEG } from './geo.js';
import { FlatBuilder, flatMaterial } from './meshes.js';
import { grainTexture } from './textures.js';
import { KitInstances, placeMatrix, instanceEdges } from './kit.js';
import { ASPHALT } from './surfaces.js';
import { laneJoins, clean } from './entrance-fan.js';

const LIFT = 80 * DEG;
const TRUCK_CABIN_RAISE_M = 1.2;
const ROOF_FADE_DEG = [16, 42], ROOF_MIN_ALPHA = 0.2; // camera looking down: canopy solid below 16°, mostly clear past 42°
const ON_GREEN = new THREE.Color(0.25, 3.2, 0.6), ON_RED = new THREE.Color(3.4, 0.25, 0.18), OFF = new THREE.Color(0.06, 0.06, 0.06);

const unit = (deg) => [Math.cos(deg * DEG), Math.sin(deg * DEG)];

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

// Booths grouped into lines across the lanes. A line's own direction u comes from the booth positions (it can
// be skewed to the lanes); n is its normal on the travel side.
function boothLines(site) {
  const lines = [];
  for (const group of ['passenger', 'commercial']) {
    const list = site.booths.filter((b) => b.group === group);
    if (!list.length) continue;
    const h = median(list.map((b) => b.heading_deg ?? 90));
    const [fx, fy] = unit(h), [rx, ry] = [fy, -fx];
    const items = list.map((b) => ({ b, r: b.x * rx + b.y * ry })).sort((a, c) => a.r - c.r);
    const gap = Math.max(4, median(items.slice(1).map((it, i) => it.r - items[i].r)) || 7);
    let cur = [items[0]];
    for (let i = 1; i <= items.length; i++) {
      if (i === items.length || items[i].r - items[i - 1].r > gap * 2.6) {
        lines.push(lineOf(group, h, cur));
        cur = [];
      }
      if (i < items.length) cur.push(items[i]);
    }
  }
  return lines.map((l) => ({ ...l, id: `${l.group}-line-${lines.filter((o) => o.group === l.group).indexOf(l) + 1}` }));
}

function lineOf(group, h, items) {
  const [fx, fy] = unit(h);
  const cx = items.reduce((s, it) => s + it.b.x, 0) / items.length, cy = items.reduce((s, it) => s + it.b.y, 0) / items.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const { b } of items) {
    sxx += (b.x - cx) ** 2;
    sxy += (b.x - cx) * (b.y - cy);
    syy += (b.y - cy) ** 2;
  }
  let ang = items.length > 1 ? 0.5 * Math.atan2(2 * sxy, sxx - syy) : (h - 90) * DEG;
  let u = [Math.cos(ang), Math.sin(ang)];
  if (u[0] * fy - u[1] * fx < 0) u = [-u[0], -u[1]];
  let nrm = [u[1], -u[0]];
  if (nrm[0] * fx + nrm[1] * fy < 0) nrm = [-nrm[0], -nrm[1]];
  const ts = items.map((it) => (it.b.x - cx) * u[0] + (it.b.y - cy) * u[1]).sort((a, c) => a - c);
  const spacingU = Math.max(3, median(ts.slice(1).map((t, i) => t - ts[i])) || 7);
  const sin = Math.abs(u[0] * fy - u[1] * fx);
  return {
    group, heading: h, items, c: [cx, cy], u, n: nrm,
    uDeg: Math.atan2(u[1], u[0]) / DEG, nDeg: Math.atan2(nrm[1], nrm[0]) / DEG,
    spacing: spacingU * Math.max(0.3, sin),
    t: (p) => (p[0] - cx) * u[0] + (p[1] - cy) * u[1],
    at: (t, d = 0) => [cx + u[0] * t + nrm[0] * d, cy + u[1] * t + nrm[1] * d],
  };
}

function nearestOnLine(pts, x, y) {
  let best = { d: Infinity, s: 0, p: pts[0] }, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (L * L)));
    const px = ax + dx * t, py = ay + dy * t, d = Math.hypot(x - px, y - py);
    if (d < best.d) best = { d, s: acc + t * L, p: [px, py] };
    acc += L;
  }
  return best;
}

// The part of a polyline between distances a and b.
function slice(pts, a, b) {
  const out = [];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay) || 1e-6;
    const lerp = (s) => [ax + ((bx - ax) * (s - acc)) / L, ay + ((by - ay) * (s - acc)) / L];
    if (acc + L >= a && acc <= b) {
      if (!out.length) out.push(lerp(Math.max(a, acc)));
      out.push(lerp(Math.min(b, acc + L)));
    }
    acc += L;
  }
  return out;
}

// Where each booth's island, cabin and lane sit. A booth given on its lane's centreline gets its island on the
// driver's left; a booth given off the lane is taken as the island position itself.
function boothRecords(site, lines) {
  const laneById = new Map(site.lanes.map((l) => [l.id, l]));
  const out = [];
  for (const line of lines) {
    for (const { b } of line.items) {
      const h = b.heading_deg ?? line.heading;
      const [fx, fy] = unit(h), [rx, ry] = [fy, -fx];
      const lane = laneById.get(b.lane_id) || site.lanes.find((l) => l.booth_id === b.id) || null;
      const near = lane ? nearestOnLine(lane.centre, b.x, b.y) : null;
      const onLane = near && near.d < 0.75;
      const w = onLane && lane.width_m ? lane.width_m : line.spacing;
      const driveW = Math.min(w - 1.4, line.group === 'commercial' ? 4.4 : 3.6);
      const islandW = Math.min(3.2, Math.max(1.4, w - driveW));
      let side = 1;
      if (near && !onLane) side = (near.p[0] - b.x) * rx + (near.p[1] - b.y) * ry >= 0 ? 1 : -1;
      const island = onLane ? [b.x - (rx * w) / 2, b.y - (ry * w) / 2] : [b.x, b.y];
      const lanePt = onLane ? [b.x, b.y] : near ? near.p : [b.x + (rx * side * w) / 2, b.y + (ry * side * w) / 2];
      const name = `${line.group === 'commercial' ? 'Commercial' : 'Passenger'} booth ${lane?.number ?? b.id}`;
      out.push({ ...b, name, h, line, lane, side, island, lanePt, laneS: near?.s ?? 0, w, islandW, driveW });
    }
  }
  return out;
}

const YELLOW = '#e2b53c';

// Lane surfaces with grain (truck lanes a warmer tint), dashed lane lines through the fan-out, solid lines,
// arrows, stop bars and painted lane numbers before each booth, yellow chevrons at island noses and in the gore
// where the two fans split.
function markings(scene, site, booths) {
  const surface = { passenger: new FlatBuilder(), commercial: new FlatBuilder() };
  const paint = new FlatBuilder(), yellow = new FlatBuilder();
  const byLane = new Map(booths.filter((b) => b.lane).map((b) => [b.lane.id, b]));
  const leftmost = new Set(), rightmost = new Set();
  for (const line of new Set(booths.map((b) => b.line))) {
    const mine = booths.filter((b) => b.line === line && b.lane).sort((p, q) => line.t(p.lanePt) - line.t(q.lanePt));
    if (mine.length) {
      leftmost.add(mine[0].lane.id);
      rightmost.add(mine.at(-1).lane.id);
    }
  }
  const joined = laneJoins(site);
  for (const lane of site.lanes) {
    const b = byLane.get(lane.id);
    const w = b ? b.w : lane.width_m || 4;
    const s0 = joined.get(lane.id) || 0;
    (surface[lane.group] || surface.passenger).ribbon(lane.centre, w + 0.2, { owner: lane.id }); // the paving stays; it covers the mapped road edges
    if (!b) continue;
    const near = slice(lane.centre, b.laneS - 85, b.laneS + 14);
    const far = slice(lane.centre, s0, b.laneS - 85);
    if (near.length > 1) {
      paint.ribbon(near, 0.15, { offset: b.driveW / 2 });
      paint.ribbon(near, 0.15, { offset: -b.driveW / 2 });
    }
    if (far.length > 1) {
      if (leftmost.has(lane.id)) paint.ribbon(far, 0.2, { offset: w / 2 });
      else paint.dashes(far, 0.15, 3, 9, { offset: w / 2 });
      if (rightmost.has(lane.id)) paint.ribbon(far, 0.2, { offset: -w / 2 });
    }
  }
  entranceLanes(site, byLane, leftmost, rightmost, surface, paint);
  const numbers = [];
  for (const b of booths) {
    const [fx, fy] = unit(b.h), [rx, ry] = [fy, -fx];
    const [cx, cy] = b.lanePt, w = b.driveW;
    const across = (d) => [[cx + (rx * w) / 2 + fx * d, cy + (ry * w) / 2 + fy * d], [cx - (rx * w) / 2 + fx * d, cy - (ry * w) / 2 + fy * d]];
    paint.ribbon(across(3.4), 0.45);
    paint.ribbon(across(-9), 0.3);
    for (const a of [16, 46]) {
      const tip = [cx - fx * a, cy - fy * a], back = (d, s) => [cx - fx * (a + d) + rx * s, cy - fy * (a + d) + ry * s];
      paint.polygon([tip, back(2.2, 0.9), back(2.2, 0.28), back(6, 0.28), back(6, -0.28), back(2.2, -0.28), back(2.2, -0.9)]);
    }
    if (b.lane?.number != null) numbers.push({ text: String(b.lane.number), x: cx - fx * 28, y: cy - fy * 28, fx, fy, rx, ry });
    const [ix, iy] = b.island, half = Math.max(0.5, b.islandW / 2 - 0.15);
    for (let k = 0; k < 4; k++) {
      const d = 7.2 + k * 2.4;
      const apex = [ix - fx * d, iy - fy * d];
      const arm = (s) => [ix - fx * (d - 1.6) + rx * s * half, iy - fy * (d - 1.6) + ry * s * half];
      yellow.ribbon([arm(-1), apex, arm(1)], 0.32);
    }
  }
  gore(site, yellow, paint);
  const grain = grainTexture({ seed: 3, amount: 0.09 });
  const meshes = ['passenger', 'commercial'].map((g, i) => {
    const m = surface[g].build(flatMaterial(ASPHALT[g], 9, { map: grain }), { renderOrder: 10 + i * 0.1, uvScale: 5 });
    m.userData.pick = { kind: 'lane' };
    scene.add(m);
    return m;
  });
  scene.add(paint.build(flatMaterial('#fbfbf8', 10, { emissive: '#ffffff', emissiveIntensity: 0.03 }), { renderOrder: 12 }));
  scene.add(yellow.build(flatMaterial(YELLOW, 10), { renderOrder: 12.5 }));
  scene.add(laneNumbers(numbers));
  return meshes;
}

const pathLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

// The traced entrance from the bridge as one marked lane, then each route's curve onto its lane marked as a lane of
// the fan, so a vehicle stays between lines from the landing to its booth lane.
function entranceLanes(site, byLane, leftmost, rightmost, surface, paint) {
  for (const e of (site.junctions || []).flatMap((j) => j.entrances || [])) {
    const routes = site.routes.filter((r) => r.group === e.group && r.entrance_m > 0);
    if (!routes.length) continue;
    const widths = routes.map((r) => byLane.get(r.lane_id)?.w).filter(Boolean);
    const W = median(widths) || 4;
    const lc = pathLength(e.centre);
    // lines begin where the entrance leaves the bridge deck: across from the first points of its drawn edges
    const mouth = e.left?.[0] && e.right?.[0] ? [(e.left[0][0] + e.right[0][0]) / 2, (e.left[0][1] + e.right[0][1]) / 2] : e.centre[0];
    const road = clean(slice(e.centre, nearestOnLine(e.centre, mouth[0], mouth[1]).s, lc + 0.5));
    (surface[e.group] || surface.passenger).ribbon(road, W + 0.2);
    paint.ribbon(road, 0.2, { offset: W / 2 });
    paint.ribbon(road, 0.2, { offset: -W / 2 });
    for (const r of routes) {
      const w = byLane.get(r.lane_id)?.w || W;
      const fan = clean(slice(r.path, lc, r.entrance_m + 0.5));
      if (fan.length < 2) continue;
      (surface[e.group] || surface.passenger).ribbon(fan, w + 0.2, { owner: r.lane_id });
      if (leftmost.has(r.lane_id)) paint.ribbon(fan, 0.2, { offset: w / 2 });
      else paint.dashes(fan, 0.15, 3, 9, { offset: w / 2 });
      if (rightmost.has(r.lane_id)) paint.ribbon(fan, 0.2, { offset: -w / 2 });
    }
  }
}

// The gore between the passenger and commercial fans: yellow edge lines and diagonal hatching.
function gore(site, yellow, paint) {
  const P = site.lanes.filter((l) => l.group === 'passenger'), C = site.lanes.filter((l) => l.group === 'commercial');
  if (!P.length || !C.length) return;
  let best = null;
  for (const a of [P[0], P.at(-1)]) {
    for (const c of [C[0], C.at(-1)]) {
      const m = a.centre[Math.floor(a.centre.length / 2)];
      const d = nearestOnLine(c.centre, m[0], m[1]).d;
      if (!best || d < best.d) best = { a, c, d };
    }
  }
  const { a, c } = best;
  const pts = slice(a.centre, 0, 1e9);
  let acc = 0, lastStripe = -99;
  for (let i = 1; i < pts.length; i++) acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const L = acc;
  for (let s = 0; s < L; s += 2) {
    const p = slice(a.centre, s, s + 0.01)[0];
    if (!p) continue;
    const n = nearestOnLine(c.centre, p[0], p[1]);
    const dx = n.p[0] - p[0], dy = n.p[1] - p[1], d = Math.hypot(dx, dy) || 1;
    const gap = d - (a.width_m || 5) / 2 - (c.width_m || 7) / 2;
    if (gap < 1.2 || gap > 45 || s - lastStripe < 6) continue;
    lastStripe = s;
    const ux = dx / d, uy = dy / d;
    const e1 = [p[0] + ux * ((a.width_m || 5) / 2 + 0.4), p[1] + uy * ((a.width_m || 5) / 2 + 0.4)];
    const e2 = [n.p[0] - ux * ((c.width_m || 7) / 2 + 0.4), n.p[1] - uy * ((c.width_m || 7) / 2 + 0.4)];
    const fwd = slice(a.centre, s, s + 4);
    const tx = fwd.length > 1 ? fwd[1][0] - fwd[0][0] : 0, ty = fwd.length > 1 ? fwd[1][1] - fwd[0][1] : 0;
    const tl = Math.hypot(tx, ty) || 1;
    const skew = Math.min(gap * 0.6, 6);
    hatch(yellow, e1, [e2[0] + (tx / tl) * skew, e2[1] + (ty / tl) * skew], site.grass || []);
  }
}

// A hatch line, left out where it would cross traced grass.
function hatch(yellow, a, b, grass) {
  const on = ([x, y]) => !grass.some((g) => inRing(x, y, g.outline));
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
  let run = [];
  for (let k = 0; k <= n; k++) {
    const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
    if (on(p)) run.push(p);
    if ((!on(p) || k === n) && run.length) {
      if (run.length > 1) yellow.ribbon([run[0], run.at(-1)], 0.4);
      run = [];
    }
  }
}

function inRing(x, y, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// Lane numbers painted on the road from one digit atlas, so all of them are a single mesh.
function laneNumbers(list) {
  const cw = 96, ch = 160;
  const c = document.createElement('canvas');
  c.width = cw * 10;
  c.height = ch;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.font = `700 ${ch * 0.95}px "IBM Plex Sans", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let d = 0; d < 10; d++) g.fillText(String(d), cw * d + cw / 2, ch * 0.55, cw * 0.92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const pos = [], uv = [], idx = [];
  const DW = 1.1, DH = 2.6;
  for (const n of list) {
    const digits = n.text.split('');
    digits.forEach((ch2, i) => {
      const off = (i - (digits.length - 1) / 2) * DW * 1.05;
      const x = n.x + n.rx * off, y = n.y + n.ry * off;
      const k = pos.length / 3;
      const corner = (sr, sf) => pos.push(x + n.rx * sr * DW / 2 + n.fx * sf * DH / 2, 0, -(y + n.ry * sr * DW / 2 + n.fy * sf * DH / 2));
      corner(-1, -1); corner(1, -1); corner(1, 1); corner(-1, 1);
      const u0 = (+ch2) / 10, u1 = (+ch2 + 1) / 10;
      uv.push(u0, 0, u1, 0, u1, 1, u0, 1);
      idx.push(k, k + 2, k + 1, k, k + 3, k + 2);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, depthTest: false, depthWrite: false, roughness: 0.9, side: THREE.DoubleSide }));
  mesh.renderOrder = 13 - 100;
  mesh.receiveShadow = true;
  return mesh;
}

// Pale concrete with joints under each canopy row.
function canopyConcrete(scene, rows) {
  const b = new FlatBuilder();
  for (const row of rows) {
    const { line, t0, t1 } = row;
    b.polygon([line.at(t0 - 1, -9), line.at(t1 + 1, -9), line.at(t1 + 1, 9), line.at(t0 - 1, 9)]);
  }
  scene.add(b.build(flatMaterial('#cfcdc6', 9, { map: grainTexture({ seed: 9, amount: 0.05, joints: 3 }) }), { renderOrder: 11, uvScale: 4.5 }));
}

function estimatePoles(rows) {
  const poles = [];
  for (const row of rows) {
    const t0 = row.t0 - 8, t1 = row.t1 + 8;
    const n = Math.max(2, Math.round((t1 - t0) / 42) + 1);
    for (const d of [-48, 38]) {
      for (let k = 0; k < n; k++) {
        const [x, y] = row.line.at(t0 + ((t1 - t0) * k) / (n - 1), d);
        poles.push({ id: `est-mast-${row.line.id}-${d < 0 ? 'a' : 'b'}${k + 1}`, name: `Mast ${k + 1}, ${row.line.group} ${d < 0 ? 'approach' : 'exit'} (estimated)`, kind: 'light-mast', x: +x.toFixed(2), y: +y.toFixed(2), height_m: 12, source: 'estimate', heading: row.line.uDeg - 90 });
      }
    }
  }
  return poles;
}

export function buildPlaza(scene, site, kit) {
  const lines = boothLines(site);
  const booths = boothRecords(site, lines);
  const laneMeshes = markings(scene, site, booths);
  const pick = { kind: 'booth', ids: booths.map((b) => b.id) };
  const inst = (name, n, opts = {}) => (kit.get(name) && n ? new KitInstances(kit.get(name), n, { scene, ...opts }) : null);
  const island = inst('booth-island', booths.length, { pick }), cabin = inst('booth-cabin', booths.length, { pick });
  const signal = inst('signal-stop-go', booths.length), barrier = inst('barrier-gate', booths.length);
  const laneSig = inst('lane-signal-arrow', booths.length, { castShadow: false });
  const laneSigX = inst('lane-signal-x', booths.length, { castShadow: false });
  const bollard = inst('bollard', booths.length * 2);
  const m = new THREE.Matrix4();
  const plinths = [];
  booths.forEach((b, i) => {
    const h = b.h, [fx, fy] = unit(h), [rx, ry] = [fy, -fx], s = b.side;
    const under = 3.1 / Math.max(0.4, Math.abs(fx * b.line.n[0] + fy * b.line.n[1]));
    const turn = s > 0 ? h - 90 : h + 90;
    const at = (df, dr) => [b.island[0] + fx * df + rx * dr * s, b.island[1] + fy * df + ry * dr * s];
    island?.setBase(i, placeMatrix(...b.island, turn, m, 0, new THREE.Vector3(b.islandW / 3.2, 1, 1)));
    const cs = Math.min(1, Math.max(0.7, b.islandW / 2.9));
    const raise = b.line.group === 'commercial' ? TRUCK_CABIN_RAISE_M : 0; // truck booths sit at cab height
    cabin?.setBase(i, placeMatrix(...b.island, turn, m, 0.3 + raise, new THREE.Vector3(cs, 1, cs)));
    if (raise) plinths.push(new THREE.BoxGeometry(2.74 * cs, raise, 3.71 * cs).translate(0, raise / 2, 0).applyMatrix4(placeMatrix(...b.island, turn, m, 0.3)));
    signal?.setBase(i, placeMatrix(...at(2.4, b.islandW / 2 - 0.3), h + 180, m, 0.3));
    barrier?.setBase(i, placeMatrix(...at(4.8, b.islandW / 2 - 0.25), s > 0 ? h - 180 : h, m, 0.3, new THREE.Vector3(1, 1, Math.min(1.1, (b.driveW - 0.2) / 3.9))));
    laneSig?.setBase(i, placeMatrix(b.lanePt[0] - fx * under, b.lanePt[1] - fy * under, h + 180, m, 5.5));
    laneSigX?.setBase(i, placeMatrix(b.lanePt[0] - fx * under, b.lanePt[1] - fy * under, h + 180, m, 5.5));
    laneSigX?.hideOwner(i, 'base', true);
    bollard?.setBase(i * 2, placeMatrix(...at(-6.6, 0), 0, m));
    bollard?.setBase(i * 2 + 1, placeMatrix(...at(6.5, 0), 0, m));
    b.index = i;
  });

  if (plinths.length) {
    const plinth = new THREE.Mesh(mergeGeometries(plinths), new THREE.MeshStandardMaterial({ color: '#d9d7d0', roughness: 0.85 }));
    plinth.castShadow = plinth.receiveShadow = true;
    scene.add(plinth);
  }

  const rows = lines.map((line) => {
    const mine = booths.filter((b) => b.line === line);
    const ts = mine.flatMap((b) => [line.t(b.island) - b.w / 2, line.t(b.lanePt) + b.w / 2, line.t(b.island) + b.w / 2, line.t(b.lanePt) - b.w / 2]);
    const t0 = Math.min(...ts) - 0.4, t1 = Math.max(...ts) + 0.4;
    const L = t1 - t0, n = Math.max(1, Math.round(L / 8)), sc = L / (8 * n);
    return { line, t0, t1, L, n, sc, h: line.nDeg, uDeg: line.uDeg, centre: line.at((t0 + t1) / 2) };
  });
  const bays = rows.reduce((s, r) => s + r.n, 0);
  const canopy = inst('canopy-bay', bays, { castShadow: true, own: true });
  const ends = inst('canopy-end', rows.length * 2, { own: true });
  let k = 0;
  rows.forEach((row, ri) => {
    const { line, t0, n, sc } = row;
    const facing = line.uDeg - 90;
    for (let j = 0; j < n; j++, k++) {
      canopy?.setBase(k, placeMatrix(...line.at(t0 + (j + 0.5) * 8 * sc), facing, m, 0, new THREE.Vector3(1, 1, sc)));
      canopy?.hideOwner(k, 'canopy-end-support', j !== n - 1);
    }
    ends?.setBase(ri * 2, placeMatrix(...line.at(t0 + n * 8 * sc), line.uDeg - 90, m));
    ends?.setBase(ri * 2 + 1, placeMatrix(...line.at(t0), line.uDeg + 90, m));
  });
  canopyConcrete(scene, rows);

  const poles = [...estimatePoles(rows), ...site.poles.map((p) => ({ ...p, name: p.name || 'High mast (traced)', height_m: p.height_m || 12 }))];
  const mast = inst('light-mast', poles.length, { pick: { kind: 'pole', ids: poles.map((p) => p.id) } });
  poles.forEach((p, i) => mast?.setBase(i, placeMatrix(p.x, p.y, p.heading ?? 0, m, 0, new THREE.Vector3(1, (p.height_m || 12) / 12.07, 1))));

  const all = [island, cabin, signal, barrier, laneSig, laneSigX, bollard, canopy, ends, mast].filter(Boolean);
  all.forEach((x) => x.commit());
  for (const x of [canopy, cabin]) if (x) scene.add(instanceEdges(x));

  const state = booths.map(() => ({ green: false, lift: 0, goal: 0 }));
  booths.forEach((b, i) => setSignal(i, false));
  function setSignal(i, green) {
    state[i].green = green;
    signal?.setLamp(i, 'lamp_green', green ? ON_GREEN : OFF);
    signal?.setLamp(i, 'lamp_red', green ? OFF : ON_RED);
    laneSig?.setLamp(i, 'lamp_arrow', ON_GREEN);
    laneSigX?.setLamp(i, 'lamp_x', ON_RED);
  }
  let colourDirty = true;
  let mapAlpha = 1, pitchAlpha = 1, shownAlpha = -1;
  const look = new THREE.Vector3();
  function applyRoof() {
    const a = mapAlpha * pitchAlpha;
    if (Math.abs(a - shownAlpha) < 0.01) return;
    shownAlpha = a;
    canopy?.setOpacity(a);
    ends?.setOpacity(a);
  }
  return {
    lines,
    rows,
    booths,
    poles,
    pickMeshes: [...(island?.meshes || []), ...(cabin?.meshes || []), ...(mast?.meshes || []), ...laneMeshes],
    setSignal(i, green) {
      if (state[i].green !== green) {
        setSignal(i, green);
        colourDirty = true;
      }
    },
    // The map view fades the canopies out (a); looking down on them also fades them, so booths and the vehicle at
    // each booth show through from above while the roof stays solid from driver height.
    setCanopyOpacity(a) {
      mapAlpha = a;
      applyRoof();
      laneSig?.meshes.forEach((m) => (m.visible = a > 0.3));
      laneSigX?.meshes.forEach((m) => (m.visible = a > 0.3));
    },
    viewFrom(camera) {
      camera.getWorldDirection(look);
      const down = Math.asin(Math.max(-1, Math.min(1, -look.y))) / DEG;
      const t = Math.min(1, Math.max(0, (down - ROOF_FADE_DEG[0]) / (ROOF_FADE_DEG[1] - ROOF_FADE_DEG[0])));
      pitchAlpha = 1 - (1 - ROOF_MIN_ALPHA) * t * t * (3 - 2 * t);
      applyRoof();
    },
    // A closed lane shows the red X lane signal instead of the green arrow.
    setLaneOpen(i, open) {
      laneSig?.hideOwner(i, 'base', !open);
      laneSigX?.hideOwner(i, 'base', open);
      laneSig?.commit(false);
      laneSigX?.commit(false);
    },
    setBarrier(i, open) {
      state[i].goal = open ? 1 : 0;
    },
    isOpen: (i) => state[i].lift > 0.95,
    tick(dt) {
      let moved = false;
      state.forEach((s, i) => {
        if (s.lift === s.goal) return;
        s.lift += Math.sign(s.goal - s.lift) * Math.min(Math.abs(s.goal - s.lift), dt / 1.4);
        const e = s.lift * s.lift * (3 - 2 * s.lift);
        barrier?.setAngle(i, 'barrier-arm', e * LIFT);
        moved = true;
      });
      if (moved) barrier?.commit(false);
      if (colourDirty) {
        signal?.commitColours();
        laneSig?.commitColours();
        laneSigX?.commitColours();
        colourDirty = false;
      }
    },
    setLampLevel(level) {
      const strip = new THREE.Color(1, 1, 1).multiplyScalar(0.25 + 3.2 * level);
      const warm = new THREE.Color(1, 0.92, 0.78).multiplyScalar(0.3 + 2.4 * level);
      canopy?.setLampAll('canopy_strip_1', strip);
      mast?.setLampAll('mast_head_a', strip);
      mast?.setLampAll('mast_head_b', strip);
      cabin?.setLampAll('booth_light', warm.multiplyScalar(0.6));
      [canopy, mast, cabin].forEach((x) => x?.commitColours());
    },
  };
}
