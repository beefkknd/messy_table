// The inspection truck as a driving rig, built beside the lab's truck from the same geometry and materials (the lab's
// truck is never touched). Parts are merged by material within each rigid piece (tractor body, trailer body, each
// wheel), which takes ~250 draws down to ~70. The tractor's rear tandem follows a path in its lane; the trailer is
// pulled by the kingpin and its axle only moves along its own length (the off-tracking of a real semi); front wheels
// steer by the bend (Ackermann's angle for the wheelbase); every wheel turns at v / r; the sprung body leans out of
// bends, squats and bobs a little.
// Manifest numbers (three.js axes: +x forward, +y up, +z right): front axle x 2.78, rear tandem centre and kingpin
// x -2.55, trailer tandem centre x -15.55, tyre radius 0.51, fifth wheel top 1.226.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise1 } from './noise.js';

const REAR_X = -2.55, FRONT_X = 2.78, TRAILER_AXLE_X = -15.55, KING_Y = 1.226;
export const WHEELBASE = FRONT_X - REAR_X, TRAILER_LEN = REAR_X - TRAILER_AXLE_X;
const R_TYRE = 0.51;
const LAMPS = { 'veh-headlights': 4, 'veh-marker-lights': 5, 'veh-rear-lights': 3.5 };

function partOf(n) {
  if (n.group === 'cargo') return null;
  if (/_wheel_\d/.test(n.name)) return n.name;
  return n.group === 'tractor' ? 'tractor' : 'trailer';
}

function mergeAll(list) {
  const names = Object.keys(list[0].attributes);
  const same = list.every((g) => Object.keys(g.attributes).length === names.length && names.every((k) => g.attributes[k]));
  const keep = same ? list : list.map((g) => {
    const c = g.clone();
    for (const k of Object.keys(c.attributes)) if (!['position', 'normal', 'aRest'].includes(k)) c.deleteAttribute(k);
    return c;
  });
  const indexed = keep.every((g) => g.index), flat = keep.map((g) => (indexed || !g.index ? g : g.toNonIndexed()));
  return mergeGeometries(flat);
}

export function createTruckRig(truck) {
  // parked (rest) placement of every mesh relative to the truck's root, read with the nodes at rest and put back after
  const saved = [...truck.nodes.values()].map((n) => [n, n.node.position.clone(), n.node.quaternion.clone()]);
  for (const n of truck.nodes.values()) {
    n.node.position.copy(n.restPos);
    n.node.quaternion.copy(n.restQuat);
  }
  truck.root.updateMatrixWorld(true);
  const rootInv = truck.root.matrixWorld.clone().invert();
  const pieces = new Map(); // part -> material -> geometries
  const hubs = new Map();
  for (const n of truck.nodes.values()) {
    const part = partOf(n);
    if (!part) continue;
    if (n.radius_m) hubs.set(part, new THREE.Vector3().setFromMatrixPosition(n.node.matrixWorld).applyMatrix4(rootInv));
    for (const o of n.meshes) {
      const mat = o.userData.plain || o.material, rel = rootInv.clone().multiply(o.matrixWorld);
      if (!pieces.has(part)) pieces.set(part, new Map());
      const byMat = pieces.get(part);
      if (!byMat.has(mat)) byMat.set(mat, []);
      byMat.get(mat).push(o.geometry.clone().applyMatrix4(rel));
    }
  }
  for (const [n, p, q] of saved) {
    n.node.position.copy(p);
    n.node.quaternion.copy(q);
  }
  truck.root.updateMatrixWorld(true);

  const tractor = new THREE.Group(), sprungT = new THREE.Group(), trailer = new THREE.Group(), sprungR = new THREE.Group();
  tractor.add(sprungT);
  trailer.add(sprungR);
  const wheels = [];
  const origin = { tractor: new THREE.Vector3(REAR_X, 0, 0), trailer: new THREE.Vector3(REAR_X, KING_Y, 0) };
  let draws = 0;
  for (const [part, byMat] of pieces) {
    const hub = hubs.get(part), isTractor = part.startsWith('tractor');
    const at = hub || origin[isTractor ? 'tractor' : 'trailer'];
    const holder = hub ? new THREE.Group() : isTractor ? sprungT : sprungR;
    for (const [mat, geos] of byMat) {
      const g = mergeAll(geos);
      g.translate(-at.x, -at.y, -at.z);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat);
      m.castShadow = m.receiveShadow = true;
      holder.add(m);
      draws++;
    }
    if (hub) {
      // a wheel's place on its carrier (relative to the carrier's origin), a steer group and a spin group
      const steer = new THREE.Group(), spin = holder;
      steer.position.copy(hub).sub(origin[isTractor ? 'tractor' : 'trailer']);
      steer.add(spin);
      (isTractor ? tractor : trailer).add(steer);
      wheels.push({ part, steer, spin, front: /tractor_wheel_1/.test(part), trailer: !isTractor });
    }
  }
  for (const byMat of pieces.values()) for (const geos of byMat.values()) geos.forEach((g) => g.dispose());

  // lamps glow while driving (the lab's values come back on exit)
  const lampMats = new Set();
  for (const h of [sprungT, sprungR]) h.traverse((o) => o.isMesh && LAMPS[o.material.name] && lampMats.add(o.material));
  const lampWas = new Map([...lampMats].map((m) => [m, m.emissiveIntensity]));

  const chromeEnv = new Map();
  for (const h of [tractor, trailer]) h.traverse((o) => o.isMesh && o.material.name === 'veh-chrome' && chromeEnv.set(o.material, o.material.envMap));
  return { tractor, trailer, sprungT, sprungR, wheels, draws, chrome: [...chromeEnv.keys()], chromeEnv,
    lampOn: (on) => lampMats.forEach((m) => (m.emissiveIntensity = on ? LAMPS[m.name] : lampWas.get(m))),
    // one kind of lamp ('veh-headlights', 'veh-marker-lights', 'veh-rear-lights') at k times its driving glow
    lamp: (name, k) => lampMats.forEach((m) => m.name === name && (m.emissiveIntensity = LAMPS[name] * k)) };
}

// Drive state on the road, in world metres (doubles). The render origin is subtracted when the rig is placed.
export function createDriver(road, rig, { lane = 1.8 } = {}) {
  const st = {
    s: 0, v: 0, a: 0, spin: 0, spinT: 0, steer: 0, t: 0,
    K: new THREE.Vector3(), A: new THREE.Vector3(), psiT: 0, psiR: 0, roll: 0, rollR: 0, pitchB: 0,
    target: 34, launch: null, // m/s on the straights (76 mph)
    wander: 1, // share of the slow drift across the lane (0 while the breakout holds the truck on its mark)
    rock: 0, nod: 0, // extra body roll and pitch (rad) on the springs: the engine catching, the shove at launch
  };
  const fr = {}, tmp = [0, 0, 0], e = new THREE.Euler(0, 0, 0, 'YZX');
  const laneAt = (t) => lane + st.wander * (0.13 * noise1(t / 7.3 + 2) + 0.05 * noise1(t / 2.1));
  // the line the rear tandem holds: the lane with its drift (less of it in a bend), set out toward the outside of a bend
  // so the cab's front swings out as far as the trailer cuts in (front 9 m ahead: a^2 k / 2 out; trailer axle 13 m back:
  // L^2 k / 2 in; 32 k balances the trailer against the cab, mirrors aside)
  const kMean = (s) => (road.curvature(s - 12) + road.curvature(s - 4) + road.curvature(s + 4) + road.curvature(s + 9)) / 4;
  const pathD = (s, t) => {
    const k = kMean(s), calm = 1 - 0.7 * Math.min(1, Math.abs(k) * 300);
    return lane + (laneAt(t) - lane) * calm + 32 * k * st.wander; // none while the breakout holds the truck on its mark
  };
  const surfY = (s, d) => road.elevation(s) + road.bank(s) * d;

  // put the rig at arc length s with speed v, the trailer straight behind (a standing start or a cut)
  function reset(s, v = st.target) {
    Object.assign(st, { s, v, a: 0, launch: null });
    pose(0);
    road.frame(s - TRAILER_LEN, fr);
    road.placeAt(fr, pathD(s - TRAILER_LEN, st.t), 0, tmp);
    st.A.set(tmp[0], 0, tmp[2]);
    st.psiR = st.psiT;
  }

  // speed: a getaway's. Flat out on the straights, braking hard enough to make each bend (3 m/s2 sideways) by the time
  // it gets there, and pulling out of it as hard as the engine can (power-limited: strong when slow, less near the top).
  // The acceleration itself moves at a limited rate (jerk), so the body's pitch and the engine follow without a jolt.
  const LAT = 3.0, BRAKE = 2.6, POWER = 24, A_MAX = 1.5, JERK = 5;
  function speedStep(dt) {
    if (st.launch) {
      const L = st.launch;
      L.t += dt;
      const u = Math.min(1, L.t / L.over), k = u * u * (3 - 2 * u);
      const v = L.curve ? L.curve(Math.min(L.t, L.over)) : L.from + (L.to - L.from) * k;
      st.a = (v - st.v) / Math.max(dt, 1e-4);
      st.v = v;
      if (u >= 1) st.launch = null;
      return;
    }
    let want = st.target;
    for (let x = 0; x <= 320; x += 10) {
      const vc = Math.sqrt(LAT / Math.max(Math.abs(road.curvature(st.s + x + WHEELBASE)), 1e-5));
      want = Math.min(want, Math.sqrt(vc * vc + 2 * BRAKE * 0.85 * x));
    }
    const aWant = want < st.v - 0.2 ? Math.max(-BRAKE, (want - st.v) * 1.5) : Math.min(A_MAX, POWER / Math.max(st.v, 1), (want - st.v) * 0.8);
    st.a += Math.max(-JERK * dt, Math.min(JERK * dt, aWant - st.a));
    st.v = Math.max(0, st.v + st.a * dt);
  }

  function pose(dt) {
    const d = pathD(st.s, st.t), d2 = pathD(st.s + Math.max(st.v, 0.5) * 0.4, st.t + 0.4);
    road.frame(st.s, fr);
    road.placeAt(fr, d, 0, tmp);
    st.K.set(tmp[0], surfY(st.s, d), tmp[2]);
    // heading of the path the rear tandem follows: the lane, plus the slow drift across it
    const dd = st.v > 0.5 ? (d2 - d) / (0.4 * st.v) : 0;
    st.psiT = fr.psi - Math.atan(dd);
    const kap = road.curvature(st.s + WHEELBASE * 0.5);
    st.steer += (Math.atan(WHEELBASE * kap) - st.steer) * Math.min(1, dt * 8);
  }

  function step(dt) {
    st.t += dt;
    const L = st.launch;
    speedStep(dt);
    // a launch that says where the truck is (dist(t), m from its mark) moves it exactly there: the breakout's door must
    // break the moment the bumper reaches it
    const ds = L?.dist ? L.s0 + L.dist(Math.min(L.t, L.over)) - st.s : st.v * dt;
    st.s += ds;
    pose(dt);
    // trailer axle: moves only along the trailer, kept TRAILER_LEN behind the kingpin
    const ux = st.K.x - st.A.x, uz = st.K.z - st.A.z, len = Math.hypot(ux, uz) || 1;
    st.A.x = st.K.x - (ux / len) * TRAILER_LEN;
    st.A.z = st.K.z - (uz / len) * TRAILER_LEN;
    st.psiR = Math.atan2(-(st.K.z - st.A.z), st.K.x - st.A.x);
    // wheels: tractor at v / r; the trailer's axle travels a little less on a bend
    st.spinT -= (ds / R_TYRE);
    st.spin -= (ds * Math.cos(st.psiT - st.psiR)) / R_TYRE;
    // body: lean out of the bend, squat on the throttle, a little road
    const lat = st.v * st.v * road.curvature(st.s);
    const k = Math.min(1, dt * 3);
    st.roll += (0.0095 * lat - st.roll) * k;
    st.rollR += (0.011 * lat - st.rollR) * Math.min(1, dt * 2);
    st.pitchB += (0.0065 * st.a - st.pitchB) * k; // nose up on the throttle, down on the brake
  }

  // place the rig in render space (origin: the world point at render 0,0,0)
  const v3 = new THREE.Vector3(), kp = new THREE.Vector3();
  function place(o) {
    const { tractor, trailer, sprungT, sprungR, wheels } = rig;
    const sR = st.s, sF = st.s + WHEELBASE, d = pathD(st.s, st.t);
    const pitch = Math.atan((surfY(sF, d) - surfY(sR, d)) / WHEELBASE), bank = Math.atan(road.bank(st.s));
    tractor.position.set(st.K.x - o.x, st.K.y, st.K.z - o.z);
    tractor.quaternion.setFromEuler(e.set(-bank, st.psiT, pitch));
    tractor.updateMatrixWorld();
    const bob = 0.006 * noise1(st.t * 2.3 + 4) + 0.003 * noise1(st.t * 6.1);
    sprungT.position.set(0, bob, 0);
    sprungT.quaternion.setFromEuler(e.set(st.roll + st.rock + 0.002 * noise1(st.t * 1.7), 0, st.pitchB + st.nod + 0.0015 * noise1(st.t * 2.9 + 1)));
    // trailer: hangs on the kingpin, its axle on the road behind
    kp.set(0, KING_Y + bob * 0.5, 0).applyMatrix4(tractor.matrixWorld);
    const sA = st.s - TRAILER_LEN * Math.cos(st.psiT - st.psiR);
    road.frame(sA, fr);
    const dA = (st.A.x - fr.x) * fr.nx + (st.A.z - fr.z) * fr.nz;
    const yA = surfY(sA, dA);
    const tp = Math.atan((kp.y - KING_Y - yA) / TRAILER_LEN);
    trailer.position.copy(kp);
    trailer.quaternion.setFromEuler(e.set(-Math.atan(road.bank(sA)), st.psiR, tp));
    sprungR.quaternion.setFromEuler(e.set(st.rollR, 0, 0));
    sprungR.position.set(0, 0.004 * noise1(st.t * 2.0 + 9), 0);
    for (const w of wheels) {
      w.steer.quaternion.setFromAxisAngle(v3.set(0, 1, 0), w.front ? st.steer : 0);
      w.spin.quaternion.setFromAxisAngle(v3.set(0, 0, 1), w.trailer ? st.spin : st.spinT);
    }
    tractor.updateMatrixWorld();
    trailer.updateMatrixWorld();
  }

  return {
    st, step, reset, place,
    // the drive from a standing truck up to speed over `over` seconds; curve(t) -> m/s replaces the S-curve and dist(t) -> m
    // its integral (breakout)
    launch(to = st.target, over = 9, curve = null, dist = null) {
      st.launch = { from: st.v, to, over, t: 0, curve, dist, s0: st.s };
    },
    laneAt,
  };
}
