// The cameras: six kinds of shot, cut between every few seconds in a shuffled order, sides varying. Moving shots follow
// through a critically damped spring (a camera that lags and settles, not one welded to the truck); all carry a little
// handheld drift, and the ones riding with the truck a road-borne shake that grows with speed. Whatever a shot asks for,
// a last framing step turns the view (and if need be widens it) so the whole truck stays inside a safe frame.
import * as THREE from 'three';
import { noise1, rng } from './noise.js';
import { groundAt } from './profile.js';

// dur s, vertical field of view (deg), shadow half-size (m), shake: share of the road-borne shake (riding cameras 1)
export const KINDS = {
  chase: { dur: 4.4, fov: 52, shadow: 34, shake: 1 },
  low: { dur: 3.4, fov: 60, shadow: 28, shake: 1.3 },
  front: { dur: 3.8, fov: 52, shadow: 30, shake: 1 },
  side: { dur: 4.2, fov: 50, shadow: 32, shake: 0.8 },
  flyby: { dur: 4.2, fov: 50, shadow: 32, shake: 0.2 },
  wide: { dur: 4.8, fov: 44, shadow: 90, shake: 0.12 },
};
const ORDER = Object.keys(KINDS);
// where the truck may sit on screen (NDC); the corner map and its readout take the bottom left
const SAFE = { x: 0.74, top: 0.72, bottom: -0.6 };
const FOV_MAX = 78;

function spring(x, v, goal, w, dt) {   // critically damped: x'' = w^2 (goal - x) - 2 w x'
  const a = v.clone().multiplyScalar(-2 * w).add(goal.clone().sub(x).multiplyScalar(w * w));
  v.addScaledVector(a, dt);
  x.addScaledVector(v, dt);
}
// how far to move an edge at e back toward the middle so it ends no further out than lim; smooth (C1), so the view
// eases into the correction instead of hitting a wall
function push(e, lim) {
  const a = lim - 0.2, w = 0.4;
  if (e <= a) return 0;
  if (e < a + w) return ((e - a) * (e - a)) / (2 * w);
  return e - lim;
}

export function createDirector({ camera, road, rig }) {
  const r = rng(20261207);
  const state = { active: false, pace: 1, kind: 'chase', side: 1, t: 0, dur: 8, n: 0, fixed: null, hold: 0, yaw: 0, pitch: 0, zoom: 1, dragging: false, auto: true };
  const pos = new THREE.Vector3(), vel = new THREE.Vector3(), aim = new THREE.Vector3(), aimV = new THREE.Vector3();
  const goal = new THREE.Vector3(), look = new THREE.Vector3();
  const f = new THREE.Vector3(), rt = new THREE.Vector3(), T = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let queue = [], cut = true, guard = null;
  const good = { yaw: 0, pitch: 0, zoom: 1 };

  // the truck's corners at rest (tractor and trailer, each in its own frame): the framing keeps all of them in view
  const corners = [];
  for (const g of [rig.tractor, rig.trailer]) {
    const p = g.position.clone(), q = g.quaternion.clone();
    g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(g, true).expandByScalar(0.15);
    g.position.copy(p); g.quaternion.copy(q); g.updateMatrixWorld(true);
    for (let i = 0; i < 8; i++) corners.push([g, new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z)]);
  }
  const W = corners.map(() => new THREE.Vector3()), C = new THREE.Vector3();
  function truckNow() {
    C.set(0, 0, 0);
    corners.forEach(([g, p], i) => C.add(W[i].copy(p).applyMatrix4(g.matrixWorld)));
    return C.multiplyScalar(1 / corners.length);
  }

  function next(kind) {
    if (!kind) {
      if (!queue.length) { // every kind once per cycle, shuffled, the one on screen last
        queue = ORDER.filter((k) => k !== state.kind);
        for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
        queue.push(state.kind);
      }
      kind = queue.shift();
    }
    state.kind = kind;
    state.side = r() < 0.5 ? 1 : -1;
    state.t = 0;
    state.dur = KINDS[kind].dur * (0.85 + 0.3 * r()) * state.pace; // pace < 1: quicker cuts (a short film)
    state.n++;
    state.fixed = null;
    state.cleared = false;
    state.yaw = state.pitch = 0;
    state.zoom = 1;
    Object.assign(good, { yaw: 0, pitch: 0, zoom: 1 });
    cut = true;
  }

  // the goal position and aim of the current shot, in render space. Truck frame: x forward from the rear tandem (the
  // bumper is at +6.6, the trailer's tail at -15), y up, z toward the sea.
  function shot(drv, o) {
    const st = drv.st, u = state.t / state.dur, side = state.side;
    const psi = st.psiT;
    f.set(Math.cos(psi), 0, -Math.sin(psi));
    rt.set(Math.sin(psi), 0, Math.cos(psi));
    T.set(st.K.x - o.x, st.K.y, st.K.z - o.z);
    const P = (x, y, z) => goal.copy(T).addScaledVector(f, x).addScaledVector(rt, z).addScaledVector(up, y);
    const L = (x, y, z) => look.copy(T).addScaledVector(f, x).addScaledVector(rt, z).addScaledVector(up, y);
    let w = 3;
    switch (state.kind) {
      case 'chase': // behind and a little above, close: the trailer's tail big, the road unrolling ahead
        P(-25 + 2.5 * u, 4.0 + 0.5 * side, 2.2 * side); L(6, 1.4, 0.4 * side); w = 2.6; break;
      case 'low': // low behind the tail, wide: the road racing under the lens, the rail and posts going by
        P(-23.5 + 2 * u, 1.3, side > 0 ? 2.7 : -3.3); L(12, 1.6, side > 0 ? 0.6 : -0.4); w = 3.4; break;
      case 'front': // ahead, low, backing away as fast as the truck comes on
        P(19.5 - 2.5 * u, 1.45, 3.4 * side); L(-8, 1.9, 0); w = 3.5; break;
      case 'side': // tracking alongside a little ahead: the cab's front three-quarters, the trailer stretching back
        P(4.5 + 2 * Math.sin(u * 2), 2.4, side > 0 ? 14.5 : -11.5); L(-5, 1.7, 0); w = 2.8; break;
      case 'flyby': {
        // a camera standing low by the road ahead: the truck comes on, roars past, goes
        if (!state.fixed) {
          const s = st.s + Math.max(st.v, 10) * 2.3, p = road.frame(s, {}), d = drv.laneAt(st.t) + (side > 0 ? 17 : -13.5), xy = [0, 0, 0];
          road.placeAt(p, d, 0, xy);
          state.fixed = new THREE.Vector3(xy[0], Math.max(groundAt(road, s, d), road.elevation(s)) + 1.7, xy[2]);
        }
        goal.set(state.fixed.x - o.x, state.fixed.y, state.fixed.z - o.z);
        L(-3, 1.8, 0); w = 4; break;
      }
      case 'wide': // a drone over the sea's edge: behind looking on along the coast, or ahead looking back down it
        if (side > 0) { P(-38 + 12 * u, 32 + 4 * u, 46); L(14, 0, 8); } else { P(70 - 12 * u, 30 + 4 * u, 42); L(-24, 0, 8); }
        w = 1.2; break;
    }
    // stay above the ground where the camera stands, and lift it until it sees the truck over any headland between
    if (!state.fixed || !state.cleared) {
      const lift = clearView(drv, o, goal, seen.copy(T).addScaledVector(up, 2.5));
      if (state.fixed) { state.fixed.y += lift; state.cleared = true; }
    }
    // springs work relative to the truck, so a moving shot settles on its place instead of trailing behind
    goal.sub(T);
    look.sub(T);
    return w;
  }

  // metres the camera at `cam` must rise to stand 1.2 m above the ground and see the aim point past the terrain
  const pt = new THREE.Vector3(), seen = new THREE.Vector3();
  function groundUnder(x, z, o, sGuess) {
    const { s, d } = road.project(x + o.x, z + o.z, sGuess);
    return groundAt(road, s, d);
  }
  function clearView(drv, o, cam, at) {
    const s0 = drv.st.s, y0 = cam.y;
    cam.y = Math.max(cam.y, groundUnder(cam.x, cam.z, o, s0) + 1.2);
    for (let tries = 0; tries < 8; tries++) {
      let blocked = false;
      for (let k = 1; k < 10 && !blocked; k++) {
        pt.lerpVectors(cam, at, k / 10);
        blocked = groundUnder(pt.x, pt.z, o, s0) > pt.y - 1;
      }
      if (!blocked) break;
      cam.y += 12;
    }
    return cam.y - y0;
  }

  // the framing: turn the view (and widen it if the truck is too big for the safe frame) until every corner of the truck
  // is inside it. Returns the field of view to use; moves `at` (the point looked at).
  const fw = new THREE.Vector3(), rw = new THREE.Vector3(), uw = new THREE.Vector3(), v = new THREE.Vector3();
  function frameTruck(cam, at, fov) {
    let tv = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const dist = Math.max(1, at.distanceTo(cam));
    for (let it = 0; it < 3; it++) {
      fw.subVectors(at, cam).normalize();
      rw.crossVectors(fw, up).normalize();
      uw.crossVectors(rw, fw);
      const th = tv * camera.aspect;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of W) {
        v.subVectors(p, cam);
        const z = v.dot(fw);
        if (z < 0.5) continue;
        const x = v.dot(rw) / (z * th), y = v.dot(uw) / (z * tv);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (x0 === Infinity) break;
      // too big for the frame: widen just enough (an extent scales as 1 / tan of the half angle)
      const k = Math.max(1, (x1 - x0) / (2 * SAFE.x * 0.94), (y1 - y0) / ((SAFE.top - SAFE.bottom) * 0.94));
      if (k > 1 && it === 0) {
        tv = Math.min(tv * k, Math.tan(THREE.MathUtils.degToRad(FOV_MAX / 2)));
        continue;
      }
      const dx = push(x1, SAFE.x) - push(-x0, SAFE.x), dy = push(y1, SAFE.top) - push(-y0, -SAFE.bottom);
      if (Math.abs(dx) + Math.abs(dy) < 1e-5) break;
      fw.addScaledVector(rw, dx * th).addScaledVector(uw, dy * tv).normalize();
      at.copy(cam).addScaledVector(fw, dist);
    }
    return THREE.MathUtils.radToDeg(2 * Math.atan(tv));
  }

  const off = new THREE.Vector3(), aimW = new THREE.Vector3(), aimOff = new THREE.Vector3(), ax = new THREE.Vector3(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e3 = new THREE.Euler();
  return {
    state,
    get shadowSize() { return KINDS[state.kind].shadow; },
    next,
    shift() {}, // springs are relative to the truck: nothing to move when the origin does
    // fn(position, test) -> metres the position had to move to be allowed (it moves it unless test)
    setGuard(fn) { guard = fn; },
    update(drv, o, dt) {
      state.t += dt;
      state.hold = Math.max(0, state.hold - dt);
      if (state.auto && state.t > state.dur && !state.dragging && state.hold === 0) next();
      const w = shot(drv, o);
      if (cut) {
        pos.copy(goal); vel.set(0, 0, 0); aim.copy(look); aimV.set(0, 0, 0);
        cut = false;
      } else {
        if (state.fixed) {
          // a standing camera stays put and pans with the truck as it goes by (a lagging pan would smear it)
          pos.copy(goal);
          aim.copy(look); aimV.set(0, 0, 0);
        } else {
          spring(pos, vel, goal, w, dt);
          spring(aim, aimV, look, w * 1.8, dt);
        }
      }
      // his drag and zoom: the camera and its aim turn about the truck's middle and close on it. A turn or zoom that
      // would take the camera under the ground or into the truck is refused (the last good one stays).
      const mid = truckNow();
      const place = () => {
        q.setFromEuler(e3.set(0, state.yaw, 0));
        off.copy(pos).add(T).sub(mid).multiplyScalar(state.zoom).applyQuaternion(q);
        ax.crossVectors(off, up).normalize();
        q2.setFromAxisAngle(ax, state.pitch);
        off.applyQuaternion(q2);
        camera.position.copy(mid).add(off);
        aimOff.copy(aim).add(T).sub(mid).multiplyScalar(state.zoom).applyQuaternion(q).applyQuaternion(q2);
        aimW.copy(mid).add(aimOff);
      };
      place();
      const turned = state.yaw !== good.yaw || state.pitch !== good.pitch || state.zoom !== good.zoom;
      if (guard && turned && guard(camera.position, true) > 0.01) {
        Object.assign(state, { yaw: good.yaw, pitch: good.pitch, zoom: good.zoom });
        place();
      } else Object.assign(good, { yaw: state.yaw, pitch: state.pitch, zoom: state.zoom });
      // handheld: a slow wander of the body; riding cameras add the road's shake, growing with the square of speed
      const K = KINDS[state.kind], k = state.kind === 'wide' ? 0.5 : 1, tt = drv.st.t;
      const road = K.shake * Math.min(1.6, (drv.st.v / 30) ** 2);
      camera.position.x += 0.05 * k * noise1(tt * 0.7 + 3) + 0.012 * road * noise1(tt * 13.1 + 2);
      camera.position.y += 0.04 * k * noise1(tt * 0.9 + 8) + 0.02 * road * (noise1(tt * 11.3 + 6) + 0.6 * noise1(tt * 2.7 + 1));
      camera.position.z += 0.05 * k * noise1(tt * 0.6 + 13) + 0.012 * road * noise1(tt * 12.7 + 4);
      guard?.(camera.position); // whatever the shot or the springs did: above the ground, out of the truck
      const dist = camera.position.distanceTo(aimW), wob = dist * (0.004 * k + 0.0018 * road);
      aimW.x += wob * noise1(tt * (0.5 + 9 * road / 2) + 1);
      aimW.y += wob * noise1(tt * (0.55 + 8 * road / 2) + 5);
      aimW.z += wob * noise1(tt * (0.45 + 7 * road / 2) + 9);
      const fov0 = K.fov * (state.kind === 'flyby' ? 1 - 0.12 * Math.min(1, state.t / state.dur) : 1);
      const fov = frameTruck(camera.position, aimW, fov0);
      camera.lookAt(aimW);
      if (road > 0) camera.rotateZ(0.004 * road * noise1(tt * 9.7 + 3));
      if (Math.abs(camera.fov - fov) > 1e-3) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    },
  };
}
