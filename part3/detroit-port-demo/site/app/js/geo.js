// Site frame helpers. Site metres: x east, y north, z up. three.js: (x, z, -y). Headings: degrees CCW from east.
import * as THREE from 'three';

export const DEG = Math.PI / 180;

export function v3(x, y, z = 0) {
  return new THREE.Vector3(x, z, -y);
}

export function siteXY(p) {
  return { x: p.x, y: -p.z };
}

// Uses the data's own metres-per-degree when meta.projection gives them.
export function makeProjection(meta) {
  const origin = meta.origin;
  const kx = meta.projection?.kx_m_per_deg_lon || 111320 * Math.cos(origin.lat * DEG);
  const ky = meta.projection?.ky_m_per_deg_lat || 110950;
  return {
    toLatLon: (x, y) => ({ lat: +(origin.lat + y / ky).toFixed(7), lon: +(origin.lon + x / kx).toFixed(7) }),
    fromLatLon: (lat, lon) => ({ x: (lon - origin.lon) * kx, y: (lat - origin.lat) * ky }),
  };
}

// A polyline sampled every `step` metres for O(1) lookups of position and heading by distance.
export function samplePath(points, step = 0.5) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = cum[cum.length - 1];
  const n = Math.max(2, Math.ceil(length / step) + 1);
  const xs = new Float32Array(n), ys = new Float32Array(n);
  let seg = 0;
  for (let k = 0; k < n; k++) {
    const s = Math.min(length, k * step);
    while (seg < points.length - 2 && cum[seg + 1] < s) seg++;
    const span = cum[seg + 1] - cum[seg] || 1;
    const t = (s - cum[seg]) / span;
    xs[k] = points[seg][0] + (points[seg + 1][0] - points[seg][0]) * t;
    ys[k] = points[seg][1] + (points[seg + 1][1] - points[seg][1]) * t;
  }
  const hs = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k - 2), b = Math.min(n - 1, k + 2);
    hs[k] = Math.atan2(ys[b] - ys[a], xs[b] - xs[a]);
  }
  return { xs, ys, hs, step, length, n };
}

// Position at distance s; beyond the ends it continues straight along the end heading.
export function pointAt(path, s, out = { x: 0, y: 0, h: 0 }) {
  const { xs, ys, hs, step, n, length } = path;
  if (s <= 0 || s >= length) {
    const k = s <= 0 ? 0 : n - 1;
    const extra = s <= 0 ? s : s - length;
    out.h = hs[k];
    out.x = xs[k] + Math.cos(out.h) * extra;
    out.y = ys[k] + Math.sin(out.h) * extra;
    return out;
  }
  const f = s / step;
  const k = Math.min(n - 2, Math.floor(f));
  const t = f - k;
  out.x = xs[k] + (xs[k + 1] - xs[k]) * t;
  out.y = ys[k] + (ys[k + 1] - ys[k]) * t;
  let dh = hs[k + 1] - hs[k];
  if (dh > Math.PI) dh -= 2 * Math.PI;
  if (dh < -Math.PI) dh += 2 * Math.PI;
  out.h = hs[k] + dh * t;
  return out;
}

// Signed area, positive when the points run counter-clockwise (x east, y north); callers orient outlines by it.
export function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[i][1] - pts[j][1]);
  return a / 2;
}

export function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

export function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Deterministic pseudo-random in [0, 1) from an integer seed.
export function rand(seed) {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function fmtDistance(m) {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

// The road an exit joins, as signed: the route number from the exit's own name ("I-75 North" gives "I-75") and the
// joined road's name.
export function exitRoadName(e, fallback = '') {
  const route = /^((?:I|US|M)-\d+[A-Z]?)\b/.exec(e.name || '')?.[1];
  return [route, e.joins_name || fallback].filter(Boolean).join(' · ');
}
