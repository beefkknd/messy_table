// Road furniture that makes the plaza read as built: kerbs along the fan edges, concrete barrier runs between and
// beside the fans, island-nose cushions with object markers, wheel-path tint and drain grates in the booth lanes,
// repeated guide arrows and edge reflectors on the fan-out, mast bases, and a fence on the port's outline with
// gaps where the routes cross it. Everything is instanced kit pieces or merged flat paint.
import * as THREE from 'three';
import { DEG } from './geo.js';
import { FlatBuilder, flatMaterial } from './meshes.js';
import { KitInstances, placeMatrix } from './kit.js';

function walk(pts, step, fn) {
  let acc = 0, next = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay);
    if (!L) continue;
    while (next <= acc + L) {
      const t = (next - acc) / L;
      fn(ax + (bx - ax) * t, ay + (by - ay) * t, Math.atan2(by - ay, bx - ax), next);
      next += step;
    }
    acc += L;
  }
  return acc;
}

function cut(pts, a, b) {
  const out = [];
  walk(pts, 1, (x, y, h, s) => s >= a && s <= b && out.push([x, y]));
  return out;
}

function offsetLine(pts, d) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[Math.max(0, i - 1)], q = pts[Math.min(pts.length - 1, i + 1)];
    const h = Math.atan2(q[1] - p[1], q[0] - p[0]);
    out.push([pts[i][0] - Math.sin(h) * d, pts[i][1] + Math.cos(h) * d]);
  }
  return out;
}

// A raised kerb along a line: top face and the face toward the road.
function kerbGeometry(lines, width = 0.3, height = 0.16) {
  const pos = [], idx = [];
  for (const pts of lines) {
    const n = pts.length;
    if (n < 2) continue;
    for (let i = 0; i < n; i++) {
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)];
      const h = Math.atan2(q[1] - p[1], q[0] - p[0]);
      const nx = -Math.sin(h) * width / 2, ny = Math.cos(h) * width / 2;
      const [x, y] = pts[i];
      pos.push(x + nx, height, -(y + ny), x - nx, height, -(y - ny), x - nx, 0, -(y - ny), x + nx, 0, -(y + ny));
    }
    const base = pos.length / 3 - n * 4;
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 4, b = a + 4;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
      idx.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
      idx.push(a + 3, b + 3, a, a, b + 3, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildPlazaDetail(scene, site, plaza, kit) {
  const m = new THREE.Matrix4();
  const booths = plaza.booths.filter((b) => b.lane);
  const edges = { left: [], right: [] };
  for (const line of plaza.lines) {
    const mine = booths.filter((b) => b.line === line).sort((p, q) => line.t(p.lanePt) - line.t(q.lanePt));
    if (!mine.length) continue;
    edges.left.push(mine[0]);
    edges.right.push(mine.at(-1));
  }
  const kerbs = [], barriers = [];
  for (const [side, list] of Object.entries(edges)) {
    for (const b of list) {
      const s = side === 'left' ? 1 : -1;
      const far = cut(b.lane.centre, 4, b.laneS - 30);
      kerbs.push(offsetLine(far, s * (b.w / 2 + 0.35)));
      walk(offsetLine(far, s * (b.w / 2 + 2.2)), 3.05, (x, y, h, d) => d > 20 && barriers.push([x, y, h / DEG]));
    }
  }
  const kerbMesh = new THREE.Mesh(kerbGeometry(kerbs), new THREE.MeshStandardMaterial({ color: '#d9d7d0', roughness: 0.85 }));
  kerbMesh.castShadow = kerbMesh.receiveShadow = true;
  scene.add(kerbMesh);

  const dark = new FlatBuilder(), wheel = new FlatBuilder(), arrows = new FlatBuilder(), dots = new FlatBuilder();
  for (const b of booths) {
    const near = cut(b.lane.centre, b.laneS - 85, b.laneS + 12);
    for (const off of [-0.95, 0.95]) wheel.ribbon(near, 0.7, { offset: off });
    walk(near, 28, (x, y, h) => {
      const c = Math.cos(h), sn = Math.sin(h), ox = -sn * (b.driveW / 2 - 0.45), oy = c * (b.driveW / 2 - 0.45);
      const P = (f, r) => [x + ox + c * f - sn * r, y + oy + sn * f + c * r];
      dark.polygon([P(-0.6, -0.25), P(0.6, -0.25), P(0.6, 0.25), P(-0.6, 0.25)]);
    });
    const far = cut(b.lane.centre, 30, b.laneS - 70);
    walk(far, 55, (x, y, h, d) => {
      if (d < 10) return;
      const c = Math.cos(h), sn = Math.sin(h);
      const P = (f, r) => [x + c * f - sn * r, y + sn * f + c * r];
      arrows.polygon([P(3, 0), P(0.8, 0.9), P(0.8, 0.28), P(-3, 0.28), P(-3, -0.28), P(0.8, -0.28), P(0.8, -0.9)]);
    });
  }
  for (const [side, list] of Object.entries(edges)) {
    for (const b of list) {
      const s = side === 'left' ? 1 : -1;
      walk(offsetLine(cut(b.lane.centre, 4, b.laneS - 20), s * (b.w / 2 - 0.05)), 6, (x, y) => dots.polygon([[x - 0.13, y - 0.13], [x + 0.13, y - 0.13], [x + 0.13, y + 0.13], [x - 0.13, y + 0.13]]));
    }
  }
  scene.add(wheel.build(flatMaterial('#7d8085', 9, { transparent: true, opacity: 0.55 }), { renderOrder: 11.5 }));
  scene.add(dark.build(flatMaterial('#3e4146', 10), { renderOrder: 12.2 }));
  scene.add(arrows.build(flatMaterial('#fbfbf8', 10), { renderOrder: 12.3 }));
  scene.add(dots.build(flatMaterial('#e8b54a', 10, { emissive: '#e3a72b', emissiveIntensity: 0.35 }), { renderOrder: 12.4 }));

  const inst = (name, n, opts = {}) => (kit.get(name) && n ? new KitInstances(kit.get(name), n, { scene, ...opts }) : null);
  const barrier = inst('concrete-barrier', barriers.length);
  barriers.forEach(([x, y, h], i) => barrier?.setBase(i, placeMatrix(x, y, h - 90, m)));

  const noses = inst('island-nose', booths.length), markers = inst('sign-diamond', booths.length), cushions = inst('water-barrier', booths.length);
  booths.forEach((b, i) => {
    const h = b.h, [fx, fy] = [Math.cos(h * DEG), Math.sin(h * DEG)];
    const at = (d) => [b.island[0] - fx * d, b.island[1] - fy * d];
    noses?.setBase(i, placeMatrix(...at(9.2), h - 90, m, 0, new THREE.Vector3(Math.max(0.6, b.islandW / 1.8), 1, 1)));
    markers?.setBase(i, placeMatrix(...at(5.5), h + 180, m, 0.3));
    cushions?.setBase(i, placeMatrix(...at(6.5), h - 180, m, 0, new THREE.Vector3(1, 1, Math.min(1.5, b.islandW / 1.2))));
  });

  const bases = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.65, 0.75, 0.55, 12).translate(0, 0.27, 0), new THREE.MeshStandardMaterial({ color: '#cfccc4', roughness: 0.9 }), Math.max(1, plaza.poles.length));
  plaza.poles.forEach((p, i) => bases.setMatrixAt(i, m.makeTranslation(p.x, 0, -p.y)));
  bases.castShadow = bases.receiveShadow = true;
  scene.add(bases);

  const outline = site.areas.find((a) => a.kind === 'apron' && a.outline.length > 4);
  const fences = [];
  if (outline) {
    const crossing = site.routes.flatMap((r) => r.path.filter((_, k) => k % 3 === 0));
    const roads = site.roads.filter((r) => r.in_plaza || ['motorway', 'motorway_link', 'trunk', 'primary', 'secondary'].includes(r.kind)).flatMap((r) => r.points);
    const blockers = [...crossing, ...roads];
    const grid = new Map();
    for (const [x, y] of blockers) {
      const k = `${Math.floor(x / 20)},${Math.floor(y / 20)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([x, y]);
    }
    const clear = (x, y) => {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [px, py] of grid.get(`${Math.floor(x / 20) + i},${Math.floor(y / 20) + j}`) || []) if (Math.hypot(px - x, py - y) < 16) return false;
      return true;
    };
    walk([...outline.outline, outline.outline[0]], 2.6, (x, y, h) => clear(x, y) && fences.push([x, y, h / DEG]));
  }
  const fence = inst('fence-panel', fences.length, { castShadow: false });
  fences.forEach(([x, y, h], i) => fence?.setBase(i, placeMatrix(x, y, h - 90, m)));

  const cones = inst('cone', booths.length * 3, { castShadow: false });
  const coneOn = booths.map(() => false);
  function placeCones() {
    booths.forEach((b, i) => {
      const [fx, fy] = [Math.cos(b.h * DEG), Math.sin(b.h * DEG)], [rx, ry] = [fy, -fx];
      for (let k = 0; k < 3; k++) {
        const r = (k - 1) * 1.1, d = 22 + k * 0.4;
        const mat = coneOn[i] ? placeMatrix(b.lanePt[0] - fx * d + rx * r, b.lanePt[1] - fy * d + ry * r, 0, m) : m.makeScale(0, 0, 0);
        cones?.setBase(i * 3 + k, mat);
      }
    });
    cones?.commit(false);
  }
  [barrier, noses, markers, cushions, fence].forEach((x) => x?.commit());
  placeCones();
  return {
    counts: { barriers: barriers.length, fences: fences.length },
    setClosed(index, closed) {
      const i = booths.findIndex((b) => b.index === index);
      if (i < 0 || coneOn[i] === closed) return;
      coneOn[i] = closed;
      placeCones();
    },
  };
}
