// Worded signs: a lane-group sign over each booth line and numbered plates per lane, an arrival gantry at the
// bridge end, a split gantry where routes part for the two exits, a large gantry at each exit (from meta.exits),
// and the freeway's name as a floating tag over the backdrop. Wording comes from the data; nothing else is invented.
import * as THREE from 'three';
import { DEG, samplePath, pointAt, exitRoadName } from './geo.js';
import { signTexture } from './textures.js';

const WHITE = new THREE.MeshStandardMaterial({ color: '#f1f1ee', roughness: 0.6 });
const GUIDE = '#16264d';
const faceTo = (deg) => (deg + 90) * DEG; // rotation.y that turns a plane's face toward site heading `deg`

function panel(tex, w, h, materials) {
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.05, roughness: 0.5 });
  materials.push(m);
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12), new THREE.MeshStandardMaterial({ color: '#cfd2d6', roughness: 0.6 }));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  face.position.z = 0.065;
  const g = new THREE.Group();
  g.add(back, face);
  back.castShadow = true;
  return g;
}

// Two posts, a beam, and panels spread across it. facing = site heading the panels face (toward the drivers).
function gantry(x, y, facing, span, panels, materials) {
  const g = new THREE.Group();
  g.position.set(x, 0, -y);
  g.rotation.y = faceTo(facing);
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.55, 8, 0.55), WHITE);
    post.position.set((s * span) / 2, 4, -0.4);
    post.castShadow = true;
    g.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 0.7, 0.7), WHITE);
  beam.position.set(0, 7.3, -0.4);
  beam.castShadow = true;
  g.add(beam);
  for (const p of panels) {
    const pn = panel(p.tex, p.w, p.h, materials);
    pn.position.set(p.x || 0, 7.3, 0.05);
    g.add(pn);
  }
  return g;
}

function plateAtlas(max) {
  const cols = 8, rows = Math.ceil(max / cols), cw = 128, ch = 96;
  const c = document.createElement('canvas');
  c.width = cols * cw;
  c.height = rows * ch;
  const g = c.getContext('2d');
  for (let n = 1; n <= max; n++) {
    const x = ((n - 1) % cols) * cw, y = Math.floor((n - 1) / cols) * ch;
    g.fillStyle = '#e3a72b';
    g.fillRect(x + 4, y + 4, cw - 8, ch - 8);
    g.fillStyle = '#1e2f5e';
    g.fillRect(x + 9, y + 9, cw - 18, ch - 18);
    g.fillStyle = '#ffffff';
    g.font = '700 60px "IBM Plex Sans", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), x + cw / 2, y + ch / 2 + 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return { t, cols, rows };
}

function lanePlates(plaza, materials) {
  const list = plaza.booths.filter((b) => Number.isFinite(b.lane?.number));
  if (!list.length) return null;
  const max = Math.max(...list.map((b) => b.lane.number));
  const { t, cols, rows } = plateAtlas(max);
  const pos = [], uv = [], idx = [];
  const W = 1.3, H = 0.95;
  for (const b of list) {
    const n = b.line.n, face = [-n[0], -n[1]];
    const ux = face[1], uy = -face[0];
    const cx = b.lanePt[0] - n[0] * 3.45, cy = b.lanePt[1] - n[1] * 3.45;
    const k = pos.length / 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pos.push(cx - ux * sx * W / 2, 6.05 + sy * H / 2, -(cy - uy * sx * W / 2));
    const c = (b.lane.number - 1) % cols, r = Math.floor((b.lane.number - 1) / cols);
    const u0 = c / cols, u1 = (c + 1) / cols, v1 = 1 - r / rows, v0 = 1 - (r + 1) / rows;
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.05, side: THREE.DoubleSide, roughness: 0.5 });
  materials.push(m);
  return new THREE.Mesh(geo, m);
}

const exitWord = (name) => (name || '').toUpperCase();

// Where the routes of one group part for different exits: the first point after the booths where two of them
// are more than 8 m apart, with each branch's turn relative to the road there.
function splitPoint(routes) {
  const byExit = new Map();
  for (const r of routes) if (!byExit.has(r.exit)) byExit.set(r.exit, r);
  if (byExit.size < 2) return null;
  const [a, b] = [...byExit.values()];
  const pa = samplePath(a.path, 1), pb = samplePath(b.path, 1);
  const p = { x: 0, y: 0, h: 0 }, q = { x: 0, y: 0, h: 0 };
  for (let s = a.booth_at_m + 20; s < pa.length; s += 4) {
    pointAt(pa, s, p);
    let best = Infinity;
    for (let t = Math.max(0, s - 200); t < Math.min(pb.length, s + 200); t += 2) {
      pointAt(pb, t, q);
      best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    }
    if (best > 8) {
      const at = { x: 0, y: 0, h: 0 }, ahead = { x: 0, y: 0, h: 0 };
      pointAt(pa, s - 90, at);
      const turn = (path, s0) => {
        pointAt(path, s0 + 70, ahead);
        let d = (Math.atan2(ahead.y - at.y, ahead.x - at.x) - at.h) / DEG;
        while (d > 180) d -= 360;
        while (d < -180) d += 360;
        return d;
      };
      let sb = 0, bd = Infinity;
      for (let t = 0; t < pb.length; t += 2) {
        pointAt(pb, t, q);
        const d = Math.hypot(at.x - q.x, at.y - q.y);
        if (d < bd) { bd = d; sb = t; }
      }
      return { x: at.x, y: at.y, heading: at.h / DEG, branches: [{ exit: a.exit, turn: turn(pa, s - 90) }, { exit: b.exit, turn: turn(pb, sb) }] };
    }
  }
  return null;
}

export function buildSigns(scene, site, plaza) {
  const materials = [];
  const group = new THREE.Group();
  scene.add(group);
  const meta = site.meta;

  for (const row of plaza.rows) {
    const nums = plaza.booths.filter((b) => b.line === row.line && Number.isFinite(b.lane?.number)).map((b) => b.lane.number);
    const range = nums.length ? `LANES ${Math.min(...nums)}–${Math.max(...nums)}` : '';
    const words = row.line.group === 'commercial' ? 'TRUCKS' : 'CARS / BUSES';
    const w = Math.min(16, Math.max(9, row.L * 0.3));
    const sign = panel(signTexture({ width: w, height: 2.6, lines: [words, range] }), w, 2.6, materials);
    const [x, y] = row.line.at((row.t0 + row.t1) / 2, -2.6);
    sign.position.set(x, 8.2, -y);
    sign.rotation.y = faceTo(row.line.nDeg + 180);
    group.add(sign);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.7, 0.25), WHITE);
      const [px, py] = row.line.at((row.t0 + row.t1) / 2 + s * w * 0.35, -2.6);
      post.position.set(px, 6.6, -py);
      group.add(post);
    }
  }
  const plates = lanePlates(plaza, materials);
  if (plates) group.add(plates);

  for (const e of meta.exits || []) {
    const word = exitWord(e.name);
    const route = /\d+/.exec(word)?.[0];
    const back = 70, h = e.heading_deg * DEG;
    const lines = e.joins_name ? [word, e.joins_name] : [word];
    const tex = signTexture({ width: 10, height: 3.2, lines, bg: GUIDE, border: '#d4f1fd', shield: route, arrow: 0 });
    group.add(gantry(e.x - Math.cos(h) * back, e.y - Math.sin(h) * back, e.heading_deg + 180, 17, [{ tex, w: 10, h: 3.2 }], materials));
  }

  for (const g of ['passenger', 'commercial']) {
    const split = splitPoint(site.routes.filter((r) => r.group === g && r.exit));
    if (!split) continue;
    const ordered = [...split.branches].sort((a, b) => b.turn - a.turn);
    const panels = ordered.map((br, i) => ({
      tex: signTexture({ width: 7, height: 2.8, lines: [exitWord(br.exit)], bg: GUIDE, border: '#d4f1fd', shield: /\d+/.exec(br.exit)?.[0], arrow: Math.max(-90, Math.min(90, br.turn)) }),
      w: 7, h: 2.8, x: (i - (ordered.length - 1) / 2) * 7.6,
    }));
    group.add(gantry(split.x, split.y, split.heading + 180, 17, panels, materials));
  }

  if (meta.entry) {
    const e = meta.entry, h = e.heading_deg * DEG;
    const cen = (grp) => {
      const bs = plaza.booths.filter((b) => b.group === grp);
      return bs.length ? [bs.reduce((s, b) => s + b.x, 0) / bs.length, bs.reduce((s, b) => s + b.y, 0) / bs.length] : null;
    };
    const side = (c) => (c ? (c[0] - e.x) * Math.sin(h) - (c[1] - e.y) * Math.cos(h) : 0);
    const carsSide = side(cen('passenger')), trucksSide = side(cen('commercial'));
    const carsRight = carsSide > trucksSide;
    const left = carsRight ? 'TRUCKS' : 'CARS / BUSES', right = carsRight ? 'CARS / BUSES' : 'TRUCKS';
    const panels = [
      { tex: signTexture({ width: 6.4, height: 2.8, lines: [left], arrow: 45 }), w: 6.4, h: 2.8, x: -7 },
      { tex: signTexture({ width: 7.4, height: 2.8, lines: ['U.S. PORT OF ENTRY', 'ALL VEHICLES STOP AT BOOTHS'] }), w: 7.4, h: 2.8, x: 0 },
      { tex: signTexture({ width: 6.4, height: 2.8, lines: [right], arrow: -45 }), w: 6.4, h: 2.8, x: 7 },
    ];
    if (!cen('passenger') || !cen('commercial')) panels.splice(0, 3, panels[1]);
    group.add(gantry(e.x + Math.cos(h) * 45, e.y + Math.sin(h) * 45, e.heading_deg + 180, 22, panels, materials));
  }

  const roadNames = [];
  for (const e of meta.exits || []) {
    const road = site.roads.find((r) => r.id === e.joins);
    if (!road || road.points.length < 2) continue;
    const m = road.points[Math.floor(road.points.length / 2)];
    roadNames.push({ id: e.id, name: exitRoadName(e, 'freeway'), x: m[0], y: m[1], z: 8 });
  }

  return {
    roadNames,
    setLevel(l) {
      for (const m of materials) m.emissiveIntensity = 0.05 + 0.55 * l;
    },
  };
}
