'use strict';
// Each reviewed track's place on the map over its whole life, built from the pipeline's sparse estimates
// for the raw tracks it was merged from. Map units are the road drawing's; headings are degrees clockwise
// from north (north is -y). These are estimates: `raw` is the pipeline's word, `smooth` is what is drawn.
window.DEMO = window.DEMO || {};
DEMO.paths = (() => {
const MEDIAN_HALF = 2;    // frames each side: a 5-frame median drops one- and two-frame outliers
const MEAN_HALF = 7;      // frames each side: a 15-frame mean, 1 s at 15 fps
const JOIN_STEP = 4;      // units in one frame: more than any vehicle moves, so two estimates meet here
const JOIN_RAMP = 30;     // frames over which the two sides of a join are eased together
const LOOK = 7, MOVING = 2.5;   // heading follows travel over +-LOOK frames once it covers MOVING units; held otherwise
const REVERSED = 120, REVERSE_MIN = 6;   // a turn-round of more than REVERSED degrees must cover REVERSE_MIN units, or it is jitter
const TURN_HALF = 4;      // frames each side over which a change of heading is spread
const FAST = 2;           // units per frame (30 m/s at 15 fps): reported, not hidden
const DEG = 180 / Math.PI;
const turn = (a, b) => ((b - a + 540) % 360) - 180;
const norm = d => ((d % 360) + 360) % 360;

function rawAt(path, frame) {   // sparse points sorted by frame, held at both ends
  const first = path[0], last = path[path.length - 1];
  const point = p => ({ x: p.xy[0], y: p.xy[1], h: p.heading_deg ?? 0 });
  if (frame <= first.frame) return point(first);
  if (frame >= last.frame) return point(last);
  let i = 1;
  while (path[i].frame < frame) i += 1;
  const a = point(path[i - 1]), b = point(path[i]), t = (frame - path[i - 1].frame) / (path[i].frame - path[i - 1].frame);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: a.h + turn(a.h, b.h) * t };
}

function filled(values) {   // straight across the unknown frames, held at the ends
  const out = Float64Array.from(values), known = [];
  out.forEach((v, i) => { if (Number.isFinite(v)) known.push(i); });
  let k = 0;
  for (let i = 0; i < out.length; i += 1) {
    if (Number.isFinite(out[i])) continue;
    while (k < known.length && known[k] < i) k += 1;
    const a = known[k - 1], b = known[k];
    out[i] = a === undefined ? out[b] : b === undefined ? out[a] : out[a] + (out[b] - out[a]) * (i - a) / (b - a);
  }
  return out;
}
function unwrapped(h) {   // known headings made continuous, so a straight fill turns the short way
  const out = Float64Array.from(h);
  let prev = NaN;
  for (let i = 0; i < out.length; i += 1) {
    if (!Number.isFinite(out[i])) continue;
    if (Number.isFinite(prev)) out[i] = prev + turn(prev, out[i]);
    prev = out[i];
  }
  return out;
}
const windowed = (values, half, pick) => Float64Array.from(values, (_, i) => pick(Array.from(values.subarray(Math.max(0, i - half), i + half + 1))));
const median = list => { const s = list.sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;

// Where two estimates meet with a gap, ease both sides towards each other; the shorter side gives way more.
function mended(x, y) {
  const n = x.length, joins = [];
  for (let i = 0; i + 1 < n; i += 1) if (Math.hypot(x[i + 1] - x[i], y[i + 1] - y[i]) > JOIN_STEP) joins.push(i);
  const ox = Float64Array.from(x), oy = Float64Array.from(y);
  joins.forEach((j, q) => {
    const before = j - (q ? joins[q - 1] : -1), after = (q + 1 < joins.length ? joins[q + 1] : n - 1) - j;
    const dx = x[j + 1] - x[j], dy = y[j + 1] - y[j], share = after / (before + after);   // part of the gap the earlier side takes
    const ease = (len, at, sx, sy) => {   // full shift at the join, none by the end of the ramp; never past the next join
      for (let k = 0; k < len; k += 1) { ox[at(k)] += sx * (1 - k / len); oy[at(k)] += sy * (1 - k / len); }
    };
    ease(Math.min(JOIN_RAMP, before), k => j - k, dx * share, dy * share);
    ease(Math.min(JOIN_RAMP, after), k => j + 1 + k, -dx * (1 - share), -dy * (1 - share));
  });
  return { x: ox, y: oy, joins: joins.length };
}

function travel(x, y) {   // direction of travel per frame; NaN where the vehicle is not clearly moving
  const n = x.length, h = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i += 1) {
    const a = Math.max(0, i - LOOK), b = Math.min(n - 1, i + LOOK), dx = x[b] - x[a], dy = y[b] - y[a];
    if (Math.hypot(dx, dy) >= MOVING) h[i] = norm(Math.atan2(dx, -dy) * DEG);
  }
  // A vehicle does not turn round on the spot: a short backward creep (a box cut by the frame edge does this) is not travel.
  let held = NaN;
  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(h[i])) continue;
    if (!Number.isFinite(held) || Math.abs(turn(held, h[i])) <= REVERSED) { held = h[i]; continue; }
    let j = i;
    while (j + 1 < n && (!Number.isFinite(h[j + 1]) || Math.abs(turn(held, h[j + 1])) > REVERSED)) j += 1;
    if (Math.hypot(x[j] - x[i], y[j] - y[i]) >= REVERSE_MIN) { held = h[i]; continue; }
    h.fill(NaN, i, j + 1);
    i = j;
  }
  return h;
}
function travelHeading(x, y, fallback, spread = TURN_HALF) {   // spread 0: held headings, no easing between them
  const n = x.length, h = travel(x, y);
  const start = h.findIndex(Number.isFinite);
  if (start < 0) return Float64Array.from(fallback);   // never moved: the pipeline's heading stands
  for (let i = 0; i < n; i += 1) if (!Number.isFinite(h[i])) h[i] = i < start ? h[start] : h[i - 1];
  return h.map((_, i) => {   // circular mean, so a held heading turns into the next one instead of snapping
    let sx = 0, sy = 0;
    for (let j = Math.max(0, i - spread); j <= Math.min(n - 1, i + spread); j += 1) { sx += Math.sin(h[j] / DEG); sy += Math.cos(h[j] / DEG); }
    return norm(Math.atan2(sx, sy) * DEG);
  });
}

// Outliers dropped, joins eased, then the 1 s mean.
function settle(x, y) {
  const join = mended(windowed(x, MEDIAN_HALF, median), windowed(y, MEDIAN_HALF, median));
  return { x: windowed(join.x, MEAN_HALF, mean), y: windowed(join.y, MEAN_HALF, mean), joins: join.joins };
}
function maxStepOf(x, y) {
  let most = 0;
  for (let i = 0; i + 1 < x.length; i += 1) most = Math.max(most, Math.hypot(x[i + 1] - x[i], y[i + 1] - y[i]));
  return most;
}

// rawById: Map of raw track id -> { path, footprint } from map.json.
function build(vehicle, rawById) {
  const first = vehicle.first_frame, n = vehicle.last_frame - first + 1;
  const box = new Array(n).fill(null), x = new Float64Array(n).fill(NaN), y = new Float64Array(n).fill(NaN), h = new Float64Array(n).fill(NaN);
  const sizes = new Map();
  for (const b of vehicle.boxes) {
    const i = b.frame - first;
    if (i < 0 || i >= n || box[i]) continue;   // one box per frame: the first listed
    box[i] = b.box;
    const raw = rawById.get(b.origin?.raw_track);
    if (!raw) continue;
    sizes.set(raw.footprint, (sizes.get(raw.footprint) || 0) + 1);
    if (!raw.path.length) continue;
    const p = rawAt(raw.path, b.frame);
    x[i] = p.x; y[i] = p.y; h[i] = p.h;
  }
  const footprint = [...sizes].sort((a, b) => b[1] - a[1]).map(s => s[0])[0] || null;
  const base = { id: vehicle.id, first, last: vehicle.last_frame, n, box, footprint };
  if (!x.some(Number.isFinite)) return { ...base, placed: false };
  const raw = { x: filled(x), y: filled(y), h: filled(unwrapped(h)).map(norm) };
  const s = settle(raw.x, raw.y), maxStep = maxStepOf(s.x, s.y);
  const smooth = { x: s.x, y: s.y, h: travelHeading(s.x, s.y, raw.h) };   // `estimate` stays as built; `smooth` is what is drawn and may be re-placed
  return { ...base, placed: true, raw, estimate: smooth, smooth, joins: s.joins, maxStep, fast: maxStep > FAST };
}

return { build, FAST, turn, filled, travel, travelHeading, settle, maxStepOf };
})();
