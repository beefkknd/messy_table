// Drawing for the 2D map and the 3D view's radar: a dark base, bold simple roads, bright live markers.
// Views map site metres to the canvas with an optional rotation (radar turns with the camera).
import { DEG, exitRoadName } from './geo.js';
import { KIND_COLOUR, cameraReach } from './label3d.js';

// One palette with a day end and a night end; setMapTheme(dark) blends between them so the map layer, the
// radar and the 3D scene change together with the time of day.
const NIGHT = {
  bg: '#080d18', land: '#0f1726', green: '#10222a', grass: '#131c22', water: '#0c2236', waterEdge: '#137fb0', building: '#18233a', buildingEdge: '#3a5577',
  casing: '#04070d', major: '#d4f1fd', mid: '#a9c3d8', minor: '#5d6f88', plaza: '#8fa3bb', lane: '#2b3a52', booth: '#8fd9f6', canopy: '#137fb0',
  passenger: '#2ab4e2', commercial: '#d4f1fd', followed: '#e3a72b', route: '#e3a72b', port: '#8fd9f6', pill: '#080d18', pillText: '#e6ecf5', outline: '#04070d',
  place: '#8fd9f6', placeGlyph: '#0b1730', exit: '#2ab4e2', exitText: '#8fd9f6',
};
const DAY = {
  bg: '#e9ecf0', land: '#e1e4e8', green: '#cbd8d0', grass: '#d6d6cc', water: '#a9c9dc', waterEdge: '#137fb0', building: '#f8f9fb', buildingEdge: '#1e2f5e',
  casing: '#7c8696', major: '#ffffff', mid: '#f4f6f8', minor: '#c6cdd6', plaza: '#b4bcc6', lane: '#98a1ac', booth: '#1e2f5e', canopy: '#1e2f5e',
  passenger: '#2ab4e2', commercial: '#0b4f74', followed: '#e3a72b', route: '#c98a12', port: '#1e2f5e', pill: '#f8f9fb', pillText: '#121c33', outline: '#ffffff',
  place: '#1e2f5e', placeGlyph: '#d4f1fd', exit: '#137fb0', exitText: '#0b4f74',
};
export const MAP = { ...NIGHT };
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function setMapTheme(dark) {
  for (const k of Object.keys(DAY)) {
    const a = hex(DAY[k]), b = hex(NIGHT[k]);
    MAP[k] = `#${a.map((v, i) => Math.round(v + (b[i] - v) * dark).toString(16).padStart(2, '0')).join('')}`;
  }
}
// Places share one marker colour; the group is told by a short code (and the badge glyph), not by hue.
export const PLACE_COLOUR = '#2ab4e2';
export const GROUP_CODE = {
  food: 'FD', shop: 'SH', fuel: 'FL', fitness: 'FT', school: 'ED', health: 'MD', worship: 'WS', park: 'PK',
  lodging: 'LG', culture: 'CU', service: 'SV', industry: 'IN', transport: 'TR', civic: 'CV',
};
const ROAD_TONE = { motorway: 'major', trunk: 'major', primary: 'mid', secondary: 'mid', motorway_link: 'mid', trunk_link: 'mid', tertiary: 'mid' };

export function viewTransform(view, w, h) {
  const s = view.scale, r = view.rot || 0, c = Math.cos(r), n = Math.sin(r);
  return {
    m: [s * c, s * n, s * n, -s * c, w / 2 - s * c * view.cx - s * n * view.cy, h / 2 - s * n * view.cx + s * c * view.cy],
    toScreen: (x, y) => [w / 2 + s * (c * (x - view.cx) + n * (y - view.cy)), h / 2 + s * (n * (x - view.cx) - c * (y - view.cy))],
    toSite: (X, Y) => {
      const u = (X - w / 2) / s, v = (Y - h / 2) / s;
      return [view.cx + c * u + n * v, view.cy + n * u - c * v];
    },
  };
}

// The pale backdrop turned into a dark base: luminance inverted, hue and saturation kept, tinted towards navy.
export function darkBackdrop(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const L = (0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]) / 255;
    const shift = (1 - 2 * L) * 255;
    p[i] = Math.max(0, Math.min(255, (p[i] + shift) * 0.55 + 8));
    p[i + 1] = Math.max(0, Math.min(255, (p[i + 1] + shift) * 0.58 + 12));
    p[i + 2] = Math.max(0, Math.min(255, (p[i + 2] + shift) * 0.62 + 20));
  }
  g.putImageData(d, 0, 0);
  return c;
}

function poly(g, pts, close = false) {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  if (close) g.closePath();
}

export function drawBase(g, t, view, data, { detail = true } = {}) {
  const { site, plaza, backdrop } = data;
  const px = 1 / view.scale;
  g.save();
  g.setTransform(...t.m);
  if (backdrop) {
    const [x0, y0, x1, y1] = site.meta.backdrop.bounds_m;
    g.save();
    g.translate(x0, y1);
    g.scale((x1 - x0) / backdrop.width, -(y1 - y0) / backdrop.height);
    g.drawImage(backdrop, 0, 0);
    g.restore();
  }
  g.fillStyle = MAP.grass;
  for (const a of data.grass || []) {
    poly(g, a.outline, true);
    g.fill();
  }
  for (const a of data.areas) {
    if (a.kind !== 'water' && a.kind !== 'green') continue;
    poly(g, a.outline, true);
    g.fillStyle = a.kind === 'water' ? MAP.water : MAP.green;
    g.fill();
    if (a.kind === 'water') {
      g.strokeStyle = MAP.waterEdge;
      g.lineWidth = 1.2 * px;
      g.stroke();
    }
  }
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const pass of ['casing', 'fill']) {
    for (const r of data.roads) {
      const w = Math.max((r.width_m || 6) * (r.kind.startsWith('motorway') || r.kind === 'trunk' ? 1.15 : 1), (ROAD_TONE[r.kind] ? 3.2 : 2) * px);
      poly(g, r.points);
      g.strokeStyle = pass === 'casing' ? MAP.casing : r.in_plaza && r.kind === 'service' ? MAP.plaza : MAP[ROAD_TONE[r.kind] || 'minor'];
      g.lineWidth = pass === 'casing' ? w + 2.4 * px : w;
      g.stroke();
    }
  }
  for (const l of site.lanes) {
    poly(g, l.centre);
    g.strokeStyle = MAP.lane;
    g.lineWidth = Math.max(l.width_m || 3.6, 1.5 * px) * 0.9;
    g.stroke();
  }
  for (const b of data.buildings) {
    poly(g, b.outline, true);
    g.fillStyle = MAP.building;
    g.fill();
    g.strokeStyle = MAP.buildingEdge;
    g.lineWidth = 1 * px;
    g.stroke();
  }
  if (detail) {
    for (const row of plaza.rows) {
      g.save();
      g.translate(...row.centre);
      g.rotate(row.uDeg * DEG);
      g.fillStyle = 'rgba(58,99,184,0.55)';
      g.fillRect(-row.L / 2, -3.3, row.L, 6.6);
      g.restore();
    }
    for (const b of plaza.booths) {
      g.fillStyle = MAP.booth;
      g.fillRect(b.x - Math.max(1.2, 2.5 * px), b.y - Math.max(1.2, 2.5 * px), Math.max(2.4, 5 * px), Math.max(2.4, 5 * px));
    }
  }
  g.restore();
}

function chevron(g, x, y, h, len, wid, fill, stroke) {
  const c = Math.cos(h), s = Math.sin(h);
  const P = (f, r) => [x + c * f - s * r, y + s * f + c * r];
  g.beginPath();
  g.moveTo(...P(len / 2, 0));
  g.lineTo(...P(-len / 2, wid / 2));
  g.lineTo(...P(-len / 3, 0));
  g.lineTo(...P(-len / 2, -wid / 2));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.stroke();
  }
}

export function drawLive(g, t, view, data, opts = {}) {
  const { vehicles, followed, labels, places, selected, plaza } = data;
  const zoomed = view.scale > 1.4;
  g.save();
  g.lineWidth = 1;
  if (followed?.pose) {
    g.setLineDash([6, 5]);
    g.strokeStyle = MAP.route;
    g.lineWidth = 2;
    const path = followed.route.path;
    g.beginPath();
    for (let s = followed.s; s < path.length; s += 4) {
      const k = Math.min(path.n - 1, Math.round(s / path.step));
      const [X, Y] = t.toScreen(path.xs[k], path.ys[k]);
      s === followed.s ? g.moveTo(X, Y) : g.lineTo(X, Y);
    }
    g.stroke();
    g.setLineDash([]);
  }
  for (const p of opts.poles || []) {
    const [X, Y] = t.toScreen(p.x, p.y);
    g.beginPath();
    g.arc(X, Y, zoomed ? 3.5 : 2, 0, Math.PI * 2);
    g.fillStyle = p.source === 'estimate' ? 'rgba(242,182,50,0.0)' : '#f2b632';
    g.strokeStyle = '#f2b632';
    g.fill();
    g.stroke();
  }
  for (const v of vehicles) {
    if (!v.pose) continue;
    const truck = v.group === 'commercial';
    const col = v === followed ? MAP.followed : truck ? MAP.commercial : MAP.passenger;
    if (truck && v.trailerPose && zoomed) {
      const tp = v.trailerPose;
      const [X, Y] = t.toScreen(tp.x, tp.y);
      const a = (view.rot || 0) - tp.h;
      g.save();
      g.translate(X, Y);
      g.rotate(a);
      g.fillStyle = col;
      g.globalAlpha = 0.75;
      g.fillRect(-14.5 * view.scale, -1.25 * view.scale, 14 * view.scale, 2.5 * view.scale);
      g.restore();
    }
    const [X, Y] = t.toScreen(v.pose.x, v.pose.y);
    const len = Math.max(zoomed ? 9 : 7, (v.front + (v.trailer ? 2 : v.rear)) * view.scale);
    chevron(g, X, Y, (view.rot || 0) - v.pose.h, len, len * 0.7, col, MAP.outline);
    if (v === followed) {
      const pulse = 10 + 4 * Math.sin(performance.now() / 260);
      g.beginPath();
      g.arc(X, Y, pulse, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(255,176,0,0.8)';
      g.lineWidth = 2;
      g.stroke();
      g.lineWidth = 1;
    }
  }
  for (const it of labels) {
    const [X, Y] = t.toScreen(it.x, it.y);
    const colour = it.id === selected ? MAP.followed : KIND_COLOUR[it.kind] || '#fff';
    if (it.kind === 'camera' && it.camera) {
      const c = it.camera;
      const r = Math.max(24, cameraReach(c) * Math.cos(c.tilt_deg * DEG) * view.scale);
      const h = (view.rot || 0) - c.heading_deg * DEG;
      g.beginPath();
      g.moveTo(X, Y);
      g.arc(X, Y, r, h - (c.fov_deg * DEG) / 2, h + (c.fov_deg * DEG) / 2);
      g.closePath();
      g.fillStyle = colour + '38';
      g.fill();
      g.strokeStyle = colour;
      g.lineWidth = 1.5;
      g.stroke();
    }
    g.beginPath();
    g.arc(X, Y, it.kind === 'camera' ? 5 : 4.5, 0, Math.PI * 2);
    g.fillStyle = colour;
    g.fill();
    g.strokeStyle = '#05070a';
    g.lineWidth = 1.5;
    g.stroke();
    if (opts.text && it.label) text(g, it.label, X + 8, Y - 8, colour);
  }
  if (opts.port) {
    const [X, Y] = t.toScreen(0, 0);
    g.save();
    g.translate(X, Y);
    g.fillStyle = MAP.port;
    g.strokeStyle = '#05070a';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(9, -6);
    g.lineTo(8, 4);
    g.lineTo(0, 10);
    g.lineTo(-8, 4);
    g.lineTo(-9, -6);
    g.closePath();
    g.stroke();
    g.fill();
    g.fillStyle = '#1e2f5e';
    g.fillRect(-4, -4, 8, 2.4);
    g.fillRect(-4, 0, 8, 2.4);
    g.restore();
    if (opts.text) text(g, 'PORT OF ENTRY', X + 14, Y + 4, MAP.port);
  }
  const insp = data.inspected?.();
  if (insp?.pose && !insp.dead) {
    const [X, Y] = t.toScreen(insp.pose.x, insp.pose.y);
    g.beginPath();
    g.arc(X, Y, 13, 0, Math.PI * 2);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.stroke();
  }
  if (opts.exits) drawExits(g, t, view, data.site);
  const chosen = places.find((p) => p.id === selected);
  if (chosen) {
    const [X0, Y0] = t.toScreen(0, 0), [X1, Y1] = t.toScreen(chosen.x, chosen.y);
    g.setLineDash([10, 7]);
    g.strokeStyle = MAP.route;
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(X0, Y0);
    g.lineTo(X1, Y1);
    g.stroke();
    g.setLineDash([]);
    if (opts.text) text(g, `${(Math.hypot(chosen.x, chosen.y) / 1000).toFixed(1)} km`, (X0 + X1) / 2 + 6, (Y0 + Y1) / 2, MAP.route);
  }
  for (const p of places) {
    const [X, Y] = t.toScreen(p.x, p.y);
    if (p.id === selected) {
      g.beginPath();
      g.arc(X, Y, 15, 0, Math.PI * 2);
      g.strokeStyle = MAP.followed;
      g.lineWidth = 2.5;
      g.stroke();
    }
    placeBadge(g, X, Y, p.group, (p.rank ?? 99) <= 5 ? 11 : 9);
    if (opts.text) text(g, p.name, X + 14, Y + 4);
  }
  g.restore();
}

export function text(g, s, x, y, colour = MAP.pillText) {
  g.font = '600 12px "IBM Plex Sans", -apple-system, "Segoe UI", sans-serif';
  const w = g.measureText(s).width;
  g.fillStyle = MAP.pill + 'd8';
  g.beginPath();
  g.roundRect(x - 5, y - 12, w + 10, 17, 4);
  g.fill();
  g.fillStyle = colour;
  g.fillText(s, x, y);
}

// A round badge with a simple drawn symbol per group (our own shapes).
export function placeBadge(g, X, Y, group, r = 9.5) {
  g.save();
  g.translate(X, Y);
  g.beginPath();
  g.arc(0, 0, r + 2, 0, Math.PI * 2);
  g.fillStyle = '#05070a';
  g.fill();
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fillStyle = MAP.place;
  g.fill();
  g.scale(r / 9.5, r / 9.5);
  g.fillStyle = g.strokeStyle = MAP.placeGlyph;
  g.lineWidth = 1.8;
  g.lineCap = 'round';
  const S = {
    health: () => { g.fillRect(-1.6, -5, 3.2, 10); g.fillRect(-5, -1.6, 10, 3.2); },
    park: () => { g.beginPath(); g.moveTo(0, -6); g.lineTo(5, 2); g.lineTo(-5, 2); g.closePath(); g.fill(); g.fillRect(-0.9, 2, 1.8, 4); },
    shop: () => { g.fillRect(-4.5, -2, 9, 7); g.beginPath(); g.arc(0, -2, 2.6, Math.PI, 0); g.stroke(); },
    fitness: () => { g.fillRect(-6, -3, 2.4, 6); g.fillRect(3.6, -3, 2.4, 6); g.fillRect(-4, -0.9, 8, 1.8); },
    food: () => { g.beginPath(); g.moveTo(-2.5, -5); g.lineTo(-2.5, 5); g.moveTo(2.5, -5); g.lineTo(2.5, 5); g.moveTo(-4, -5); g.lineTo(-4, -1); g.lineTo(-1, -1); g.lineTo(-1, -5); g.stroke(); },
    fuel: () => { g.beginPath(); g.moveTo(0, -6); g.quadraticCurveTo(5, 1, 0, 5); g.quadraticCurveTo(-5, 1, 0, -6); g.fill(); },
    industry: () => { g.beginPath(); g.moveTo(-6, 5); g.lineTo(-6, -1); g.lineTo(-2, -4); g.lineTo(-2, -1); g.lineTo(2, -4); g.lineTo(2, -1); g.lineTo(6, -4); g.lineTo(6, 5); g.closePath(); g.fill(); },
    school: () => { g.beginPath(); g.moveTo(-6, -1); g.lineTo(0, -5); g.lineTo(6, -1); g.lineTo(0, 3); g.closePath(); g.fill(); g.fillRect(-0.8, 3, 1.6, 3); },
    lodging: () => { g.fillRect(-6, 0, 12, 3); g.fillRect(-6, -4, 2, 8); g.fillRect(-3, -3, 5, 3); },
    culture: () => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 2.6 : 6; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.fill(); },
    transport: () => { g.fillRect(-4.5, -5, 9, 8); g.fillStyle = MAP.place; g.fillRect(-3, -3.5, 6, 3); g.fillStyle = MAP.placeGlyph; g.fillRect(-4, 3, 2, 2); g.fillRect(2, 3, 2, 2); },
    civic: () => { g.fillRect(-5, -5, 10, 2); g.fillRect(-4, -2, 2, 6); g.fillRect(-1, -2, 2, 6); g.fillRect(2, -2, 2, 6); g.fillRect(-5, 4, 10, 1.6); },
    worship: () => { g.beginPath(); g.arc(0, 0, 4, Math.PI, 0); g.lineTo(4, 5); g.lineTo(-4, 5); g.closePath(); g.fill(); },
  };
  (S[group] || (() => { g.beginPath(); g.arc(0, 0, 3, 0, Math.PI * 2); g.fill(); }))();
  g.restore();
}

export function drawCompass(g, x, y, rot) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.beginPath();
  g.moveTo(0, -13);
  g.lineTo(5, 3);
  g.lineTo(0, 0);
  g.lineTo(-5, 3);
  g.closePath();
  g.fillStyle = '#e3a72b';
  g.fill();
  g.translate(0, -21);
  g.rotate(-rot);
  g.font = '600 10px "IBM Plex Mono", monospace';
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.fillText('N', 0, 4);
  g.restore();
}

// Labelled arrows at the entry and exits (meta.entry, meta.exits) and the freeway name on the road each exit joins.
function drawExits(g, t, view, site) {
  const entry = site.meta.entry ? [{ ...site.meta.entry, name: 'Entry from Canada', isEntry: true }] : [];
  for (const e of [...entry, ...(site.meta.exits || [])]) {
    const [X, Y] = t.toScreen(e.x, e.y);
    const a = (view.rot || 0) - (e.heading_deg * Math.PI) / 180;
    g.save();
    g.translate(X, Y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(22, 0);
    g.lineTo(4, -11);
    g.lineTo(4, -5);
    g.lineTo(-16, -5);
    g.lineTo(-16, 5);
    g.lineTo(4, 5);
    g.lineTo(4, 11);
    g.closePath();
    g.fillStyle = MAP.exit;
    g.strokeStyle = MAP.outline;
    g.lineWidth = 2;
    g.stroke();
    g.fill();
    g.restore();
    text(g, `${e.isEntry ? '' : 'EXIT · '}${e.name || ''}`.toUpperCase(), X + 18, Y - 14, MAP.exitText);
    const road = site.roads.find((r) => r.id === e.joins);
    if (road && road.points.length > 1) {
      const m = road.points[Math.floor(road.points.length / 2)];
      const [RX, RY] = t.toScreen(m[0], m[1]);
      const name = exitRoadName(e);
      if (name) text(g, name, RX + 8, RY + 4);
    }
  }
}
