'use strict';
// The owner's placing rule: the direction from the camera to a vehicle can be trusted, its distance cannot.
// A track that drives against the traffic of the road it was put on is really farther along the same line of
// sight, where the flow runs its way. Flow comes from the study's road graph: one-way carriageways and a
// clockwise ring, each a centre-line with a heading and a half width per station.
DEMO.flow = (() => {
const CELL = 20;                 // grid cell, units: wider than any half width plus NEAR, so 3x3 cells cover a lookup
const NEAR = 4;                  // units outside a kerb that still count as on that carriageway when judging an estimate
const AGAINST = 120, AGREE = 60; // degrees between travel and flow
const SUSTAINED = 15;            // frames of wrong-way movement (1 s at 15 fps) before a stretch is re-placed
const BRIDGE = 5;                // frames of doubt inside a wrong-way run that do not end it
const HEAD_ON_TURN = 120, HEAD_ON_FRAMES = 5, HEAD_ON_AGAINST = 90;
const STEP = 1, REACH = 330;     // sampling along the line of sight, units
const RING = 'ring';             // the ring's id in the road graph
const SNAP_DEG = 2;              // a hand-placed point this close to the line of sight is taken to be on it
const RAD = Math.PI / 180;
const { turn, filled, travel, travelHeading, settle, maxStepOf, FAST } = DEMO.paths;

function index(graph) {
  const cells = new Map();
  graph.segments.forEach(seg => seg.centre.forEach(([x, y], i) => {
    const key = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push({ seg: seg.id, x, y, heading: seg.heading_compass[i], half: seg.half_width[i] });
  }));
  return cells;
}
function flowsAt(cells, x, y, slack) {   // every carriageway this point is on: { seg, heading, off (from its centre-line) }
  const best = new Map(), cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
  for (let gx = cx - 1; gx <= cx + 1; gx += 1) for (let gy = cy - 1; gy <= cy + 1; gy += 1) for (const st of cells.get(`${gx},${gy}`) || []) {
    const off = Math.hypot(st.x - x, st.y - y), had = best.get(st.seg);
    if (off <= st.half + slack && (!had || off < had.off)) best.set(st.seg, { seg: st.seg, heading: st.heading, off });
  }
  return [...best.values()];
}

// Degrees between travel and the kindest flow at the track's place, per frame; NaN where it is not moving or not on a road.
function againstSeries(track, cells) {
  const { x, y } = track.smooth, h = travel(x, y);
  return h.map((dir, i) => {
    if (!Number.isFinite(dir)) return NaN;
    const flows = flowsAt(cells, x[i], y[i], NEAR);
    return flows.length ? Math.min(...flows.map(f => Math.abs(turn(dir, f.heading)))) : NaN;
  });
}
function wrongRuns(diff, limit, need) {   // [first, last] of each stretch with at least `need` frames over the limit
  const runs = [];
  let a = -1, b = -1, count = 0;
  const close = () => { if (count >= need) runs.push([a, b]); a = -1; count = 0; };
  diff.forEach((d, i) => {
    if (d > limit) { if (a < 0) a = i; b = i; count += 1; } else if (a >= 0 && i - b > BRIDGE) close();
  });
  if (a >= 0) close();
  return runs;
}

function corners(x, y, h, { length: L, width: W }) {
  const a = (h - 90) * RAD, ux = Math.cos(a), uy = Math.sin(a);
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([p, q]) => [x + (p * ux * L - q * uy * W) / 2, y + (p * uy * L + q * ux * W) / 2]);
}
function overlap(A, B) {   // separating axes of two rectangles
  for (const quad of [A, B]) for (let i = 0; i < 2; i += 1) {
    const ax = quad[i + 1][0] - quad[i][0], ay = quad[i + 1][1] - quad[i][1];
    const a = A.map(([x, y]) => x * ax + y * ay), b = B.map(([x, y]) => x * ax + y * ay);
    if (Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a)) return false;
  }
  return true;
}
// Pairs of footprints meeting nose to nose for several frames.
function headOnPairs(tracks) {
  const met = new Map(), placed = tracks.filter(t => t.placed);
  placed.forEach((a, i) => placed.slice(i + 1).forEach(b => {
    for (let f = Math.max(a.first, b.first); f <= Math.min(a.last, b.last); f += 1) {
      const p = f - a.first, q = f - b.first, A = a.smooth, B = b.smooth;
      if (Math.abs(turn(A.h[p], B.h[q])) <= HEAD_ON_TURN || Math.hypot(A.x[p] - B.x[q], A.y[p] - B.y[q]) > (a.size.length + b.size.length) / 2) continue;
      if (!overlap(corners(A.x[p], A.y[p], A.h[p], a.size), corners(B.x[q], B.y[q], B.h[q], b.size))) continue;
      const key = `${a.id}|${b.id}`;
      if (!met.has(key)) met.set(key, { a, b, frames: [] });
      met.get(key).frames.push(f);
    }
  }));
  return [...met.values()].filter(m => m.frames.length >= HEAD_ON_FRAMES);
}
// Of each head-on pair, the one against the flow gets its wrong-way stretch listed.
function headOnRuns(tracks, diffs) {
  const runs = new Map();
  for (const { a, b, frames } of headOnPairs(tracks)) {
    const worst = t => Math.max(-1, ...frames.map(f => diffs.get(t.id)[f - t.first]).filter(Number.isFinite));
    const t = worst(a) >= worst(b) ? a : b;
    if (worst(t) <= HEAD_ON_AGAINST) continue;
    const hit = wrongRuns(diffs.get(t.id), HEAD_ON_AGAINST, 1).filter(([s, e]) => frames.some(f => f - t.first >= s && f - t.first <= e));
    runs.set(t.id, [...(runs.get(t.id) || []), ...hit]);
  }
  return runs;
}

// Distances along one line of sight, from the estimate outward, at which a carriageway flows the vehicle's way:
// one per carriageway crossed, taken where the line passes nearest its centre-line.
function candidates(cells, [cx, cy], bearing, from, heading) {
  const out = [], sx = Math.sin(bearing), sy = -Math.cos(bearing);
  let run = null;
  for (let s = from; s <= REACH; s += STEP) {
    const ok = flowsAt(cells, cx + s * sx, cy + s * sy, 0).filter(f => Math.abs(turn(heading, f.heading)) <= AGREE).sort((p, q) => p.off - q.off)[0];
    if (ok && run && run.seg === ok.seg) { if (ok.off < run.off) run = { seg: ok.seg, off: ok.off, s }; continue; }
    if (run) out.push(run.s);
    run = ok ? { seg: ok.seg, off: ok.off, s } : null;
  }
  return run ? [...out, run.s] : out;
}

// Re-place the wrong-way stretches: same bearing from the camera frame by frame, a new distance. The stretch takes in
// the standstill either side of it (a parked vehicle gives no direction of its own). Smoothing is then done on the
// distance alone, so the bearing stays exactly the estimate's.
function placeFar(track, diff, runs, limit, cells, cam) {
  const { x, y } = track.smooth, n = track.n, moving = Array.from(travel(x, y), Number.isFinite), h = travelHeading(x, y, track.raw.h, 0);
  const { bearing, dist } = sight(track, cam), far = Float64Array.from(dist);
  let frames = 0, failed = 0;
  for (const [s, e] of runs) {
    let a = s, b = e;
    while (a > 0 && !moving[a - 1]) a -= 1;
    while (b < n - 1 && !moving[b + 1]) b += 1;
    const cands = i => candidates(cells, cam, bearing[i], dist[i], h[i]);
    const anchor = Array.from({ length: e - s + 1 }, (_, k) => s + k).find(i => diff[i] > limit && cands(i).length);
    if (anchor === undefined) { failed += e - s + 1; continue; }
    const pick = new Float64Array(b - a + 1).fill(NaN);
    pick[anchor - a] = cands(anchor)[0];
    const follow = (i, prev) => { const c = cands(i); return c.length ? c.reduce((best, v) => (Math.abs(v - prev) < Math.abs(best - prev) ? v : best)) : NaN; };
    for (let i = anchor + 1, prev = pick[anchor - a]; i <= b; i += 1) { pick[i - a] = follow(i, prev); if (Number.isFinite(pick[i - a])) prev = pick[i - a]; }
    for (let i = anchor - 1, prev = pick[anchor - a]; i >= a; i -= 1) { pick[i - a] = follow(i, prev); if (Number.isFinite(pick[i - a])) prev = pick[i - a]; }
    filled(pick).forEach((d, k) => { far[a + k] = d; });
    frames += b - a + 1;
  }
  if (!frames) return { ...track, wrongWay: { frames: failed, placed: false } };
  return { ...repathed(track, bearing, far, cam, cells), far: { frames, failed } };
}

const sight = (track, cam) => {   // each frame of the estimate as a bearing (radians, clockwise from north) and a distance from the camera
  const { x, y } = track.estimate;
  return { bearing: Float64Array.from(x, (v, i) => Math.atan2(v - cam[0], -(y[i] - cam[1]))), dist: Float64Array.from(x, (v, i) => Math.hypot(v - cam[0], y[i] - cam[1])) };
};
// A re-placed vehicle that never clearly moves has no travel to take a heading from, and the estimate's heading belonged
// to the road it was on before: it takes the flow of the carriageway it now stands on.
const laneHeading = (cells, x, y, fallback) => Float64Array.from(x, (v, i) => { const f = flowsAt(cells, v, y[i], NEAR).sort((p, q) => p.off - q.off)[0]; return f ? f.heading : fallback[i]; });
// The same bearings with new distances: the distance is eased like any path, then heading follows the new travel.
function repathed(track, bearing, far, cam, cells) {
  const eased = settle(far, new Float64Array(track.n));
  const x = Float64Array.from(eased.x, (d, i) => cam[0] + d * Math.sin(bearing[i])), y = Float64Array.from(eased.x, (d, i) => cam[1] - d * Math.cos(bearing[i]));
  const maxStep = maxStepOf(x, y);
  return { ...track, smooth: { x, y, h: travelHeading(x, y, laneHeading(cells, x, y, track.raw.h)) }, joins: track.joins + eased.joins, maxStep, fast: maxStep > FAST };
}

// Where one line of sight meets the far side of the ring: the second stretch of ring it crosses, beyond the island.
// A line that misses the island gets the next carriageway out from the estimate instead. NaN: nothing lies outward.
function farCrossing(cells, [cx, cy], bearing, from) {
  const sx = Math.sin(bearing), sy = -Math.cos(bearing), samples = [];
  for (let s = 0; s <= REACH; s += STEP) samples.push({ s, flows: flowsAt(cells, cx + s * sx, cy + s * sy, 0) });
  const nearestCentre = seg => (best, { s, flows }) => { const f = flows.find(q => q.seg === seg); return f && (!best || f.off < best.off) ? { s, off: f.off } : best; };
  const onRing = samples.filter(m => m.flows.some(f => f.seg === RING));
  const gap = onRing.findIndex((m, i) => i && m.s - onRing[i - 1].s > STEP);
  if (gap > 0) { const far = onRing.slice(gap).reduce(nearestCentre(RING), null); return far.s > from ? far.s : NaN; }
  const here = new Set((samples.find(m => m.s >= from) || { flows: [] }).flows.map(f => f.seg));
  const beyond = samples.filter(m => m.s > from), met = beyond.findIndex(m => m.flows.some(f => !here.has(f.seg)));
  if (met < 0) return NaN;
  const seg = beyond[met].flows.find(f => !here.has(f.seg)).seg, end = beyond.findIndex((m, i) => i > met && !m.flows.some(f => f.seg === seg));
  return beyond.slice(met, end < 0 ? beyond.length : end).reduce(nearestCentre(seg), null).s;
}
// The owner's word for a track: its whole life goes to the far crossing of each frame's line of sight.
function forceFar(track, cells, cam) {
  const { bearing, dist } = sight(track, cam), target = Float64Array.from(dist, (d, i) => farCrossing(cells, cam, bearing[i], d));
  const found = target.filter(Number.isFinite).length;
  if (!found) return { ...track, far: null, forced: { placed: false } };
  return { ...repathed(track, bearing, filled(target), cam, cells), far: { frames: track.n, failed: track.n - found, by: 'owner' } };
}

// Hand-placed points. Each one says how much farther (or nearer) than the estimate the vehicle is at its frame, and, when
// it is clearly off the line of sight, by what angle. Both are carried to every other frame, straight between points and
// held before the first and after the last, so one point moves the whole track and a second bends it.
function keyed(track, keys, cam, cells) {
  const { bearing, dist } = sight(track, cam);
  const marks = keys.map(k => {
    const i = k.frame - track.first, off = turn(bearing[i] / RAD, Math.atan2(k.xy[0] - cam[0], -(k.xy[1] - cam[1])) / RAD);
    return { i, factor: Math.hypot(k.xy[0] - cam[0], k.xy[1] - cam[1]) / dist[i], off: Math.abs(off) > SNAP_DEG ? off * RAD : 0 };
  });
  const at = (i, field) => {
    const next = marks.findIndex(m => m.i >= i);
    if (next === 0) return marks[0][field];
    if (next < 0) return marks[marks.length - 1][field];
    const a = marks[next - 1], b = marks[next];
    return a[field] + (b[field] - a[field]) * (i - a.i) / (b.i - a.i);
  };
  const x = Float64Array.from(dist, (d, i) => cam[0] + d * at(i, 'factor') * Math.sin(bearing[i] + at(i, 'off')));
  const y = Float64Array.from(dist, (d, i) => cam[1] - d * at(i, 'factor') * Math.cos(bearing[i] + at(i, 'off')));
  const maxStep = maxStepOf(x, y);
  return { ...track, smooth: { x, y, h: travelHeading(x, y, cells ? laneHeading(cells, x, y, track.raw.h) : track.raw.h) }, far: null, wrongWay: null, byHand: keys.length, maxStep, fast: maxStep > FAST };
}

// forced: ids the owner says are on the far side; they skip the wrong-way test.
function apply(tracks, cells, cam, forced = []) {
  const diffs = new Map(tracks.filter(t => t.placed).map(t => [t.id, againstSeries(t, cells)]));
  const headOn = headOnRuns(tracks, diffs);
  return tracks.map(t => {
    if (!t.placed) return t;
    if (forced.includes(t.id)) return forceFar(t, cells, cam);
    const diff = diffs.get(t.id), byAngle = wrongRuns(diff, AGAINST, SUSTAINED), byHeadOn = headOn.get(t.id) || [];
    if (!byAngle.length && !byHeadOn.length) return t;
    const runs = [...byAngle, ...byHeadOn].sort((p, q) => p[0] - q[0]).reduce((all, r) => { const last = all[all.length - 1]; return last && r[0] <= last[1] ? [...all.slice(0, -1), [last[0], Math.max(last[1], r[1])]] : [...all, r]; }, []);
    return { ...placeFar(t, diff, runs, HEAD_ON_AGAINST, cells, cam), trigger: byAngle.length ? 'angle' : 'head-on' };
  });
}

return { apply, keyed, index, flowsAt, againstSeries, wrongRuns, headOnPairs };
})();
