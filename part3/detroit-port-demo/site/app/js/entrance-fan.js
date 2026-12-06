// Routes from the bridge reach their lanes by their own curve (site/build/entrance.py), entrance_m metres in. Lane
// marking and lane furniture on a lane begin where its route has joined it; before that the route's fan is marked.

function nearestS(pts, x, y) {
  let best = Infinity, at = 0, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (L * L)));
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) (best = d), (at = acc + t * L);
    acc += L;
  }
  return at;
}

function pointAlong(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay);
    if (acc + L >= s && L > 0) return [ax + ((bx - ax) * (s - acc)) / L, ay + ((by - ay) * (s - acc)) / L];
    acc += L;
  }
  return pts.at(-1);
}

// lane id -> metres along the lane where its route has joined it
export function laneJoins(site) {
  const lanes = new Map(site.lanes.map((l) => [l.id, l]));
  const out = new Map();
  for (const r of site.routes) {
    const lane = lanes.get(r.lane_id);
    if (!lane || !(r.entrance_m > 0)) continue;
    const [x, y] = pointAlong(r.path, r.entrance_m);
    out.set(lane.id, nearestS(lane.centre, x, y));
  }
  return out;
}

// Consecutive points closer than 5 cm removed: a zero-length first step turns an offset line's end sideways.
export function clean(pts) {
  return pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.05);
}
