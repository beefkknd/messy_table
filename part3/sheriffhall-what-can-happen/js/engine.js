// The player's model, with no drawing in it: where each vehicle is at a time (path + keys), the state the study gave it
// (the grid's stretches, never worked out again here), and the picture box round what shows of it.
// The geometry follows code/viewstudy: possible.pose, scene.project, cover._face_points and cover.blocked.
// Runs in the page and under node (tests/player_check.js).
(function (root) {
  const E = {};
  const RAD = Math.PI / 180, NEAR_M = 0.5, CELL_M = 0.5, SHORT = 1e-6;
  const mod = (a, n) => ((a % n) + n) % n;

  // compass heading -> unit vector; x east, y south
  E.unit = (h) => [Math.sin(h * RAD), -Math.cos(h * RAD)];
  E.base = (label) => label.split(' ')[0];

  // ---- scenes -------------------------------------------------------------------------------------------------
  // A compact scene (playerdata.compact) as actors with keys, stretches and events.
  E.scene = function (base, chunk, key, packed) {
    const v = base.vocab, [actors, runs, events] = packed;
    const pairs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };
    const mine = pairs(actors[0][4]);
    const cast = actors.map(([role, size, path, lateral, keys], k) => ({
      role: v.roles[role], size: v.sizes[size], path: base.paths[v.paths[path]], pathName: v.paths[path], lateral,
      keys: Array.isArray(keys) ? pairs(keys) : mine.map(([t, d]) => [t, d + keys]), runs: runs[k], dims: base.sizes[v.sizes[size]],
    }));
    const found = [];
    for (let i = 0; i < events.length; i += 4) {
      found.push({ step: events[i], t: events[i] * v.step_s, role: v.roles[events[i + 1]], event: v.events[events[i + 2]], why: v.whys[events[i + 3]], feeds: base.events.feeds[events[i + 2]] });
    }
    const duration = Math.max(...cast.map((a) => a.keys[a.keys.length - 1][0]));
    return { id: `${chunk}.${key}`, chunk, key, cast, events: found, duration, labels: v.labels, step: v.step_s, fps: base.settings.fps, frames: Math.floor(duration * base.settings.fps + 1e-9) + 1 };
  };

  // distance along the path at a time: straight lines between the keys, held before the first and after the last
  E.dAt = function (keys, t) {
    const n = keys.length;
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    for (let i = 0; i < n - 1; i++) {
      const [t0, d0] = keys[i], [t1, d1] = keys[i + 1];
      if (t >= t0 && t < t1) return d0 + (t - t0) / (t1 - t0) * (d1 - d0);
    }
    return keys[n - 1][1];
  };

  // a vehicle that has driven its path to the end has left the scene
  E.present = (actor, t) => t <= actor.keys[actor.keys.length - 1][0] + 1e-9;

  E.standing = function (keys, t) {
    for (let i = 0; i < keys.length - 1; i++) if (keys[i][0] <= t && t <= keys[i + 1][0] && Math.abs(keys[i + 1][1] - keys[i][1]) < 1e-9 && keys[i + 1][0] > keys[i][0]) return true;
    return false;
  };

  // (x, y, heading) at distance d along a path, moved `lateral` metres to the driver's left; past either end it runs straight on
  E.pose = function (path, d, lateral) {
    const dd = path.d, n = dd.length, inside = Math.min(Math.max(d, dd[0]), dd[n - 1]);
    let lo = 0, hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (dd[mid] < inside) lo = mid + 1; else hi = mid; }
    const i = Math.min(Math.max(lo - 1, 0), n - 2), f = (inside - dd[i]) / (dd[i + 1] - dd[i]);
    const turn = mod(path.heading[i + 1] - path.heading[i] + 180, 360) - 180, heading = mod(path.heading[i] + f * turn, 360);
    const fwd = E.unit(heading), a = path.xy[i], b = path.xy[i + 1], over = d - inside;
    return { x: a[0] + f * (b[0] - a[0]) + over * fwd[0] + lateral * fwd[1], y: a[1] + f * (b[1] - a[1]) + over * fwd[1] - lateral * fwd[0], heading };
  };

  // the study's state for an actor at a time: the stretch that holds the last grid step at or before it
  E.stateAt = function (scene, actor, t) {
    const runs = actor.runs, last = runs[runs.length - 1], step = Math.min(Math.floor(t / scene.step + 1e-6), last);
    let label = runs[1];
    for (let i = 0; i + 1 < runs.length; i += 2) { if (runs[i] <= step) label = runs[i + 1]; else break; }
    return scene.labels[label];
  };

  // ---- the camera ---------------------------------------------------------------------------------------------
  E.view = function (base, chunk) {
    const v = base.chunks[chunk].view, b = v.pan * RAD, t = v.tilt * RAD;
    return { eye: [base.tripod.xy[0], base.tripod.xy[1], base.tripod.height_m], pan: v.pan, hfov: v.hfov, tilt: v.tilt, halfHeight: 1 / v.aspect, scale: Math.tan(v.hfov * RAD / 2),
      forward: [Math.sin(b) * Math.cos(t), -Math.cos(b) * Math.cos(t), Math.sin(t)], right: [Math.cos(b), Math.sin(b), 0], up: [-Math.sin(b) * Math.sin(t), Math.cos(b) * Math.sin(t), Math.cos(t)] };
  };

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  E.toCamera = function (view, p) {
    const rel = [p[0] - view.eye[0], p[1] - view.eye[1], p[2] - view.eye[2]];
    return [dot(rel, view.right), dot(rel, view.up), dot(rel, view.forward)];
  };
  const flat = (view, c) => [c[0] / c[2] / view.scale, c[1] / c[2] / view.scale];
  // a world point in the picture: x from -1 to 1, y up on the same scale; null behind the near plane
  E.project = (view, p) => { const c = E.toCamera(view, p); return c[2] >= NEAR_M ? flat(view, c) : null; };
  const cut = (a, b) => { const f = (NEAR_M - a[2]) / (b[2] - a[2]); return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), NEAR_M]; };

  // a world polygon as a picture polygon, cut at the near plane; null when all of it is behind
  E.clipPolygon = function (view, pts) {
    const c = pts.map((p) => E.toCamera(view, p)), out = [];
    for (let i = 0; i < c.length; i++) {
      const cur = c[i], prev = c[(i + c.length - 1) % c.length];
      if ((cur[2] >= NEAR_M) !== (prev[2] >= NEAR_M)) out.push(cut(prev, cur));
      if (cur[2] >= NEAR_M) out.push(cur);
    }
    return out.length >= 3 ? out.map((p) => flat(view, p)) : null;
  };

  // a world line as picture lines: the stretches in front of the near plane
  E.clipLine = function (view, pts) {
    const c = pts.map((p) => E.toCamera(view, p)), runs = [];
    let run = [];
    for (let i = 0; i < c.length; i++) {
      const inside = c[i][2] >= NEAR_M;
      if (i && inside !== (c[i - 1][2] >= NEAR_M)) run.push(cut(c[i - 1], c[i]));
      if (inside) run.push(c[i]); else if (run.length) { runs.push(run); run = []; }
    }
    if (run.length) runs.push(run);
    return runs.filter((r) => r.length >= 2).map((r) => r.map((p) => flat(view, p)));
  };

  // ---- a vehicle as a solid box -------------------------------------------------------------------------------
  E.vehicle = (pose, dims) => ({ x: pose.x, y: pose.y, heading: pose.heading, length: dims.length, width: dims.width, height: dims.height });

  const frame = (v) => { const fwd = E.unit(v.heading); return [fwd, [fwd[1], -fwd[0]]]; };
  const corner = (v, fwd, left, a, b, z) => [v.x + a * v.length / 2 * fwd[0] + b * v.width / 2 * left[0], v.y + a * v.length / 2 * fwd[1] + b * v.width / 2 * left[1], z];
  const FACES = { front: [[1, 1, 0], [1, -1, 0], [1, -1, 1], [1, 1, 1]], back: [[-1, 1, 0], [-1, -1, 0], [-1, -1, 1], [-1, 1, 1]], left: [[1, 1, 0], [-1, 1, 0], [-1, 1, 1], [1, 1, 1]],
    right: [[1, -1, 0], [-1, -1, 0], [-1, -1, 1], [1, -1, 1]], top: [[1, 1, 1], [1, -1, 1], [-1, -1, 1], [-1, 1, 1]] };

  // the faces whose outside is turned to the eye: [{name, pts (4 world corners), far (distance of its middle from the eye)}]
  E.shown = function (view, v) {
    const [fwd, left] = frame(v), middle = [v.x, v.y, v.height / 2], out = [];
    for (const [name, spec] of Object.entries(FACES)) {
      const pts = spec.map(([a, b, z]) => corner(v, fwd, left, a, b, z * v.height));
      const m = [0, 1, 2].map((k) => (pts[0][k] + pts[1][k] + pts[2][k] + pts[3][k]) / 4);
      const outward = [m[0] - middle[0], m[1] - middle[1], m[2] - middle[2]], toEye = [view.eye[0] - m[0], view.eye[1] - m[1], view.eye[2] - m[2]];
      if (dot(outward, toEye) > 0) out.push({ name, pts, far: Math.hypot(toEye[0], toEye[1], toEye[2]) });
    }
    return out;
  };

  E.footprint = function (v) { const [fwd, left] = frame(v); return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => corner(v, fwd, left, a, b, 0)); };

  const local = (v, fwd, left, p) => { const rx = p[0] - v.x, ry = p[1] - v.y; return [rx * fwd[0] + ry * fwd[1], rx * left[0] + ry * left[1], p[2]]; };
  const grid = (size) => { const n = Math.max(Math.round(size / CELL_M), 4), out = []; for (let k = 0; k < n; k++) out.push((k + 0.5) / n - 0.5); return out; };

  // sample points on the faces turned to the eye, as cover._face_points lays them (world coordinates)
  E.facePoints = function (v, eye) {
    const [fwd, left] = frame(v), el = local(v, fwd, left, eye), out = [];
    const gl = grid(v.length).map((g) => g * v.length), gw = grid(v.width).map((g) => g * v.width), gh = grid(v.height).map((g) => (g + 0.5) * v.height);
    const add = (x, y, z, normal) => {
      if ((el[0] - x) * normal[0] + (el[1] - y) * normal[1] + (el[2] - z) * normal[2] > 0) out.push([v.x + x * fwd[0] + y * left[0], v.y + x * fwd[1] + y * left[1], z]);
    };
    for (const sign of [1, -1]) {
      for (const y of gw) for (const z of gh) add(sign * v.length / 2, y, z, [sign, 0, 0]);
      for (const x of gl) for (const z of gh) add(x, sign * v.width / 2, z, [0, sign, 0]);
    }
    for (const x of gl) for (const y of gw) add(x, y, v.height, [0, 0, 1]);
    return out;
  };

  // does the straight line from the eye to p pass through the box v? (slab test, as cover.blocked)
  E.blocked = function (eye, p, v) {
    const [fwd, left] = frame(v), a = local(v, fwd, left, eye), q = local(v, fwd, left, p);
    const lo = [-v.length / 2, -v.width / 2, 0], hi = [v.length / 2, v.width / 2, v.height];
    let near = -Infinity, far = Infinity;
    for (let k = 0; k < 3; k++) {
      const d = q[k] - a[k];
      if (Math.abs(d) < 1e-12) { if (a[k] < lo[k] || a[k] > hi[k]) return false; continue; }
      const t1 = (lo[k] - a[k]) / d, t2 = (hi[k] - a[k]) / d;
      near = Math.max(near, Math.min(t1, t2));
      far = Math.min(far, Math.max(t1, t2));
    }
    return near <= far && far > SHORT && near < 1 - SHORT;
  };

  // the picture box round what shows of v past the others and inside the frame: [x0, x1, y0, y1], or null
  E.look = function (view, v, others) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of E.facePoints(v, view.eye)) {
      const px = E.project(view, p);
      if (!px || Math.abs(px[0]) > 1 || Math.abs(px[1]) > view.halfHeight) continue;
      if (others.some((o) => E.blocked(view.eye, p, o))) continue;
      x0 = Math.min(x0, px[0]); x1 = Math.max(x1, px[0]); y0 = Math.min(y0, px[1]); y1 = Math.max(y1, px[1]);
    }
    return x1 >= x0 ? [x0, x1, y0, y1] : null;
  };

  // ---- one moment: everything the three drawings need, worked out once -----------------------------------------
  const BOXED = { part: true, whole: true, shared: true, inside: true, small: true };
  E.moment = function (scene, view, t) {
    const there = scene.cast.map((actor) => {
      if (!E.present(actor, t)) return { role: actor.role, size: actor.size, present: false, label: 'gone', state: 'gone', box: null };
      const pose = E.pose(actor.path, E.dAt(actor.keys, t), actor.lateral), label = E.stateAt(scene, actor, t);
      return { role: actor.role, size: actor.size, present: true, pose, vehicle: E.vehicle(pose, actor.dims), label, state: E.base(label), standing: E.standing(actor.keys, t), box: null };
    });
    for (const a of there) {
      if (a.present && BOXED[a.state]) a.box = E.look(view, a.vehicle, there.filter((o) => o !== a && o.present).map((o) => o.vehicle));
    }
    return { t, frame: Math.round(t * scene.fps), actors: there };
  };

  root.PlayerEngine = E;
})(typeof window !== 'undefined' ? window : globalThis);
