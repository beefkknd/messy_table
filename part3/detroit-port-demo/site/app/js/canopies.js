// Which plaza building footprints are drive-through canopies, decided from the data: a footprint that a simulated
// route, a lane, or a mapped carriageway passes through (or that is traced and named as a canopy) is a roof on columns,
// never walls across a lane. Pure geometry, no three.js, so tests can run it in node.

export const CANOPY_CLEAR_M = 4.8; // underside of the roof: room for a truck
const FASCIA_M = 1.2;
const CARRIAGEWAY = new Set(['motorway', 'motorway_link', 'trunk', 'primary', 'primary_link', 'secondary', 'tertiary']);
const COLUMN_GAP_M = 0.5; // clear of the widest vehicle's side
const PATH_HALF_M = 1.6; // half the widest vehicle (trucks 2.6 m, mirrors) about a route or lane centreline
const COLUMN_SPAN_M = 12; // most a column stands from the next along a clear stretch

export function inRing(x, y, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function crosses(pts, ring, step = 1) {
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 0; k <= n; k++) if (inRing(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, ring)) return true;
  }
  return false;
}

// Every path that vehicles use or that is drawn as a carriageway, with its half width.
export function drivenPaths(site) {
  return [
    ...site.routes.map((r) => ({ id: r.id, pts: r.path, half: PATH_HALF_M })),
    ...site.lanes.map((l) => ({ id: l.id, pts: l.centre, half: PATH_HALF_M })),
    ...site.roads.filter((r) => CARRIAGEWAY.has(r.kind)).map((r) => ({ id: r.id, pts: r.points, half: (r.width_m || 7) / 2 })),
  ];
}

// building id -> the ids of the paths that pass through it (or ['named canopy'])
export function driveThrough(site) {
  const paths = drivenPaths(site);
  const out = new Map();
  for (const b of site.buildings.filter((x) => x.in_plaza)) {
    const by = paths.filter((p) => crosses(p.pts, b.outline)).map((p) => p.id);
    if (!by.length && /canopy/i.test(b.name || '')) by.push('named canopy');
    if (by.length) out.set(b.id, by);
  }
  return out;
}

// Drive-through footprints over a booth row: the booth canopy (plaza.js) is their roof, so they are not drawn again.
export function boothCanopies(site, through = driveThrough(site)) {
  const booths = site.booths || [];
  return new Set([...through.keys()].filter((id) => {
    const b = site.buildings.find((x) => x.id === id);
    return booths.some((o) => inRing(o.x, o.y, b.outline));
  }));
}

export const canopyBase = (b) => Math.max(CANOPY_CLEAR_M, Math.max(3, b.height_m || 8) - FASCIA_M);

function distToPath(x, y, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

// Column spots: along two lines parallel to the footprint's long axis, one column in the middle of each stretch that
// is clear of every driven path, so columns stand on islands and verges and never in a lane.
export function columnSpots(b, site) {
  const ring = b.outline;
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of ring) (sxx += (x - cx) ** 2), (syy += (y - cy) ** 2), (sxy += (x - cx) * (y - cy));
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(a), uy = Math.sin(a), vx = -uy, vy = ux;
  const along = ring.map(([x, y]) => (x - cx) * ux + (y - cy) * uy), across = ring.map(([x, y]) => (x - cx) * vx + (y - cy) * vy);
  const [u0, u1, v0, v1] = [Math.min(...along), Math.max(...along), Math.min(...across), Math.max(...across)];
  const near = drivenPaths(site).filter((p) => p.pts.some(([x, y]) => Math.hypot(x - cx, y - cy) < 400));
  const clear = (x, y) => inRing(x, y, ring) && near.every((p) => distToPath(x, y, p.pts) > p.half + COLUMN_GAP_M);
  const spots = [];
  const inset = Math.min(1.5, (v1 - v0) / 4);
  for (const v of v1 - v0 > 6 ? [v0 + inset, v1 - inset] : [(v0 + v1) / 2]) {
    let run = [];
    for (let u = u0; u <= u1 + 0.25; u += 0.5) {
      const x = cx + ux * u + vx * v, y = cy + uy * u + vy * v;
      if (u <= u1 && clear(x, y)) run.push([x, y]);
      else if (run.length) {
        if (run.length >= 2) {
          const k = Math.max(1, Math.ceil((run.length * 0.5) / COLUMN_SPAN_M));
          for (let j = 0; j < k; j++) spots.push(run[Math.floor(((j + 0.5) / k) * run.length)]);
        }
        run = [];
      }
    }
  }
  return spots;
}
