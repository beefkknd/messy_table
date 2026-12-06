// Simulated traffic: arrivals at the bridge end, car-following (IDM) along each route, queueing without overlap
// through a shared occupancy grid, a stop at the booth, release when the barrier is up, exit at the route end.
import { samplePath, pointAt, rand } from './geo.js';

const CELL = 3;
const S0 = 2.2;
const PASSENGER = [['sedan', 22], ['suv', 22], ['pickup', 18], ['suv-large', 9], ['hatchback', 8], ['minivan', 7], ['van', 5], ['estate', 3], ['van-small', 3], ['coach', 2], ['police-suv', 2]];
const TRACTORS = [['tractor-long-nose', 45], ['tractor-long-nose-daycab', 30], ['tractor-coe-daycab', 13], ['tractor-coe-sleeper', 12]];
const TRAILERS = [['trailer-box', 40], ['trailer-container', 20], ['trailer-curtain', 16], ['trailer-flatbed-coils', 14], ['trailer-tanker', 10]];
const RIGIDS = [['rigid-box', 70], ['rigid-tipper', 30]];
const RIGID_SHARE = 0.15;
const CAB_CLEARANCE = 0.3; // m between the cab back and the trailer front, coupled straight
const CAR_PAINT = ['#f3f3f0', '#f3f3f0', '#eceeef', '#c7cacd', '#b9bdc2', '#9aa0a6', '#7d838a', '#5a6068', '#3c4047', '#1f2228', '#1f2f55', '#2c3a4f'];
const TRUCK_PAINT = ['#1e2f5e', '#1e2f5e', '#1e2f5e', '#243a6e', '#192746', '#f2f2ef', '#c9ccd0', '#6b7079'];
const TRAILER_PAINT = ['#1e2f5e', '#1e2f5e', '#26386a', '#f4f4f1', '#e9e9e6', '#c3c7cc', '#9ea3a9'];

function pick(table, r) {
  const total = table.reduce((s, t) => s + t[1], 0);
  let x = r * total;
  for (const [name, w] of table) if ((x -= w) < 0) return name;
  return table[0][0];
}

function speedProfile(path, boothAt) {
  const n = Math.ceil(path.length / 2) + 1;
  const v = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = pointAt(path, k * 2 - 3), b = pointAt(path, k * 2 + 3);
    let dh = Math.abs(b.h - a.h);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    const curv = dh / 6 + 1e-4;
    const s = k * 2;
    const cruise = s < boothAt - 160 ? 15 : s > boothAt + 60 ? 13 : 8.5;
    v[k] = Math.min(cruise, Math.sqrt(2.0 / curv));
  }
  for (let k = n - 2; k >= 0; k--) v[k] = Math.min(v[k], Math.sqrt(v[k + 1] ** 2 + 2 * 1.4 * 2));
  return v;
}

export function createTraffic({ site, plaza, dims }) {
  const boothIndex = new Map(plaza.booths.map((b, i) => [b.id, i]));
  const routes = site.routes
    .map((r, i) => {
      const path = samplePath(r.path);
      const boothAt = Number.isFinite(r.booth_at_m) ? r.booth_at_m : path.length * 0.6;
      return { ...r, idx: i, path, boothAt, booth: boothIndex.get(r.booth_id) ?? -1, speed: speedProfile(path, boothAt), load: 0 };
    })
    .filter((r) => r.path.length > 20);
  const booths = plaza.booths.map(() => ({ phase: 'idle', t: 0, vehicle: null }));
  const vehicles = [];
  const grid = new Map();
  let used = [];
  let nextId = 1, seed = 7, simTime = 0;
  const cfg = { density: 1, rates: { passenger: 0.34, commercial: 0.2 }, closed: new Set() };
  const due = { passenger: 0, commercial: 0 };
  const listeners = { booth: [], remove: [], cleared: [] };
  const rnd = () => rand(seed++);
  const p = { x: 0, y: 0, h: 0 };

  // Trailers whose front would reach into this tractor's cab (the long curtain-sider on a long-nose) are not coupled to it.
  const fits = (tractor, trailer) => dims[tractor].cabBack - dims[tractor].kingpin - dims[trailer].frontX >= CAB_CLEARANCE;

  function makeVehicle(group, route) {
    const id = nextId++;
    if (group === 'commercial') {
      const common = { id, group, route, paint: TRUCK_PAINT[Math.floor(rnd() * TRUCK_PAINT.length)], accel: 0.9 + rnd() * 0.3, drive: 0.9 + rnd() * 0.12, dwell: 40 + rnd() * 50 };
      if (rnd() < RIGID_SHARE) {
        const type = pick(RIGIDS, rnd()), d = dims[type];
        return { ...common, type, trailer: null, rigidTruck: true, front: d.front, rear: d.rear, frontAxle: d.frontAxle, rearAxle: d.rearAxle, stopFront: 1.4 };
      }
      const type = pick(TRACTORS, rnd());
      const options = TRAILERS.filter(([t]) => fits(type, t));
      const trailer = pick(options.length ? options : TRAILERS, rnd());
      const d = dims[type], t = dims[trailer];
      return {
        ...common, type, trailer, front: d.front, rear: -d.kingpin + t.rear, kingpin: d.kingpin, frontAxle: d.frontAxle, rearAxle: d.rearAxle,
        trailerAxle: t.axle, trailerPaint: TRAILER_PAINT[Math.floor(rnd() * TRAILER_PAINT.length)], stopFront: type.includes('long-nose') ? 3.2 : 1.4,
      };
    }
    const type = pick(PASSENGER, rnd());
    const d = dims[type];
    const paint = type === 'police-suv' ? null : CAR_PAINT[Math.floor(rnd() * CAR_PAINT.length)];
    return {
      id, group, route, type, trailer: null, front: d.length / 2, rear: d.length / 2, paint,
      accel: type === 'coach' ? 1.0 : 1.6 + rnd() * 0.6, drive: 0.92 + rnd() * 0.14, dwell: type === 'coach' ? 55 + rnd() * 30 : type === 'police-suv' ? 8 : 20 + rnd() * 30,
      stopFront: type === 'coach' ? 1.0 : 1.5,
    };
  }

  function cellKey(x, y) {
    return ((Math.floor(x / CELL) + 32768) << 16) | (Math.floor(y / CELL) + 32768);
  }

  function insert(v) {
    if (!Number.isFinite(v.s)) return;
    const path = v.route.path;
    for (let s = v.s - v.rear; ; s += 2.4) {
      const at = Math.min(s, v.s + v.front);
      pointAt(path, at, p);
      const k = cellKey(p.x, p.y);
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      if (!list.length) used.push(list);
      list.push(v, p.x, p.y);
      if (at >= v.s + v.front) break;
    }
  }

  function rebuildGrid() {
    for (const list of used) list.length = 0;
    used = [];
    for (const v of vehicles) insert(v);
  }

  // True when v sits in a closed loop of vehicles each waiting for the next and has the lowest id in it.
  function yieldsInLoop(v, first) {
    let o = first, low = v.id;
    for (let k = 0; k < 8 && o; k++) {
      if (o === v) return v.id === low;
      low = Math.min(low, o.id);
      o = o.blocker;
    }
    return false;
  }

  // Distance from v's front to the first body point of another vehicle on v's own path ahead.
  function probe(v, look, from = v.s + v.front + 0.4) {
    const path = v.route.path;
    for (let d = 0; d <= look; d += 1.5) {
      pointAt(path, from + d, p);
      const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          const list = grid.get(((cx + i + 32768) << 16) | (cy + j + 32768));
          if (!list) continue;
          for (let n = 0; n < list.length; n += 3) {
            const o = list[n];
            if (o === v) continue;
            if ((list[n + 1] - p.x) ** 2 + (list[n + 2] - p.y) ** 2 < 2.9) return { gap: d, other: o };
          }
        }
      }
    }
    return null;
  }

  // The arrival's vehicle is drawn once and waits for room, so long rigs are not swapped for short ones that fit sooner.
  function spawn(arrival) {
    const group = arrival.group;
    const options = routes.filter((r) => r.group === group && !cfg.closed.has(r.booth));
    if (!options.length) return false;
    let best = null, bestScore = Infinity;
    for (const r of options) {
      const score = r.load + rnd() * 1.5;
      if (score < bestScore) { bestScore = score; best = r; }
    }
    const v = (arrival.v ||= makeVehicle(group, best));
    v.route = best;
    v.s = v.rear;
    v.v = 8;
    const fake = { ...v, s: 0, front: 0 };
    if (probe(fake, v.rear + v.front + 4, -1)) return false;
    v.state = best.booth >= 0 ? 'approach' : 'cleared';
    v.born = simTime;
    v.blocker = null;
    best.load++;
    vehicles.push(v);
    insert(v);
    return true;
  }

  function setPhase(bi, phase, vehicle = null) {
    const b = booths[bi];
    b.phase = phase;
    b.t = 0;
    if (vehicle !== undefined) b.vehicle = vehicle;
    for (const fn of listeners.booth) fn(bi, phase);
  }

  function stepBooths(dt) {
    booths.forEach((b, bi) => {
      b.t += dt;
      if (b.phase === 'inspect' && b.t >= b.vehicle.dwell) setPhase(bi, 'open', b.vehicle);
      else if (b.phase === 'open' && b.t >= 1.5 && b.vehicle.state === 'inspect') {
        b.vehicle.state = 'cleared';
        b.vehicle.boothEnd = simTime;
        for (const fn of listeners.cleared) fn(b.vehicle);
      }
      else if (b.phase === 'open' && b.vehicle.state === 'cleared') {
        const v = b.vehicle;
        if (v.dead || v.s - v.rear > v.route.boothAt + 7) setPhase(bi, 'closing', null);
      } else if (b.phase === 'closing' && b.t >= 1.6) setPhase(bi, 'idle', null);
    });
  }

  function stepVehicles(dt) {
    rebuildGrid();
    for (const v of vehicles) {
      const r = v.route;
      const k = Math.min(r.speed.length - 1, Math.max(0, Math.round(v.s / 2)));
      const v0 = Math.max(1, r.speed[k] * v.drive);
      const look = Math.min(80, 8 + v.v * 2.2 + (v.v * v.v) / 2.5);
      let gap = Infinity, lead = 0;
      const hit = probe(v, look);
      if (hit && !yieldsInLoop(v, hit.other)) {
        gap = hit.gap;
        lead = hit.other.v;
        v.blocker = hit.other;
      } else v.blocker = null;
      if (v.state !== 'cleared' && r.booth >= 0) {
        const stopGap = r.boothAt + v.stopFront - (v.s + v.front);
        if (stopGap + S0 < gap) {
          gap = Math.max(0, stopGap + S0);
          lead = 0;
        }
        if (v.state === 'approach' && stopGap < 0.8 && v.v < 0.5 && booths[r.booth].phase === 'idle') {
          v.state = 'inspect';
          v.boothStart = simTime;
          setPhase(r.booth, 'inspect', v);
        }
      }
      const A = v.accel, B = 2.2, T = 1.1;
      const sStar = S0 + v.v * T + (v.v * (v.v - lead)) / (2 * Math.sqrt(A * B));
      let a = A * (1 - (v.v / v0) ** 4) - (gap < Infinity ? A * (Math.max(0, sStar) / Math.max(0.1, gap)) ** 2 : 0);
      a = Math.max(-7, a);
      v.v = Math.max(0, v.v + a * dt);
      let ds = v.v * dt;
      if (gap < Infinity) ds = Math.min(ds, Math.max(0, gap - 0.6));
      if (ds < v.v * dt) v.v = ds / dt;
      v.s += ds;
      v.braking = a < -0.4 || v.v < 0.3;
      if (v.state === 'approach' && v.v < 0.5 && v.queueStart == null && r.boothAt - v.s < 600) v.queueStart = simTime;
    }
    for (let i = vehicles.length - 1; i >= 0; i--) {
      const v = vehicles[i];
      if (v.s - v.rear >= v.route.path.length) {
        v.dead = true;
        vehicles.splice(i, 1);
        for (const fn of listeners.remove) fn(v);
      }
      if (v.state === 'cleared' && !v.unloaded) {
        v.unloaded = true;
        v.route.load--;
      }
    }
  }

  // Arrivals join one first-come queue at the bridge end, so a truck waiting for room is not overtaken by cars.
  const arrivals = [];
  function stepSpawns(dt) {
    for (const g of ['passenger', 'commercial']) {
      due[g] += dt * cfg.rates[g] * cfg.density * (cfg.groupShare?.[g] ?? 1) * (0.7 + rnd() * 0.6);
      while (due[g] >= 1) {
        due[g] -= 1;
        if (arrivals.length < 8) arrivals.push({ group: g, v: null });
      }
    }
    while (arrivals.length && vehicles.length < 700 && spawn(arrivals[0])) arrivals.shift();
  }

  function step(dt) {
    let left = dt;
    while (left > 1e-6) {
      const h = Math.min(0.12, left);
      simTime += h;
      stepSpawns(h);
      stepVehicles(h);
      stepBooths(h);
      left -= h;
    }
  }

  return {
    routes,
    vehicles,
    booths,
    cfg,
    step,
    get time() {
      return simTime;
    },
    warm(seconds) {
      for (let t = 0; t < seconds; t += 0.24) step(0.24);
    },
    on(kind, fn) {
      listeners[kind].push(fn);
    },
    // The plain-language state of one vehicle for its detail card.
    phase(v) {
      if (v.state === 'inspect') return 'at booth';
      if (v.state === 'cleared') return v.s - v.rear < v.route.boothAt + 8 ? 'released' : 'leaving';
      return v.queueStart != null ? 'queued' : 'approaching';
    },
    stats() {
      const s = { passenger: 0, commercial: 0, queued: { passenger: 0, commercial: 0 } };
      for (const v of vehicles) {
        s[v.group]++;
        if (v.state !== 'cleared') s.queued[v.group]++;
      }
      return s;
    },
  };
}
