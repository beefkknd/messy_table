// The breakout: Live is pressed, the pale lab page becomes the lit white room around the truck; the lights go out bank by
// bank until only daylight under the big door is left; in the dark the starter cranks and the engine roars; the high
// beams strike with the song's first bar and the truck revs in its own light through the quiet, rising intro, charges,
// and hits the door as the kick comes in; daylight floods in, the room comes apart behind it and the coast
// road takes over. The song (music.js) sets the times from the beams on; every beat is a named moment on the live clock
// and every picture a function of that clock, so the cut scene can be scrubbed, and the clock follows the music (audio.js).
// Shots: S1 the lab's own view, moving round to the truck's silhouette against the door as the room goes dark; S2 low in
// front as the engine starts and the beams strike into the lens; S2b side-on, the beams across the room, as it revs and
// charges; S3 behind on the land side as it hits the door; S4 outside on the road ahead; then a whip into the chase camera.
import * as THREE from 'three';
import { createLabRoom, ROOM } from './lab-room.js';
import { createPuffs } from './puffs.js';
import { groundAt } from './profile.js';
import { makeSounds, revs, IDLE_RPM, toWav } from './sfx.js';
import { mixScore, MIX } from './audio.js';
import { SONG } from './music.js';
import { createHeadlights } from './headlights.js';
import { noise1, rng } from './noise.js';

const LAB_X = 2.55; // the lab's origin is this far ahead of the rig's tractor origin (the rear tandem)
const A1 = 5.2, A2 = 2.2, VMAX = 25; // launch: m/s2 to the door, m/s2 after it, cruise
const HOME = { pos: [11, 11, 24.5], target: [-6.9, 1.6, 0.6] }; // the lab camera's home (inspect-camera.js)
// before the song: the room revealed, the four banks going out (the back of the room first), a beat of dark, the
// starter, the engine catching; the beams then strike on the song's first bar and the rest is cut to the song
export const BEATS = { reveal: [0.1, 1.0], off: [1.75, 2.2, 2.65, 3.1], ignite: 4.3, catch: 5.15, beams: 5.55 };
const onSong = (m) => BEATS.beams + (m - SONG.beams); // story time at song time m
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const ss = (a, b, x) => ease((x - a) / (b - a));
const lerp3 = (a, b, u) => a.map((v, i) => v + (b[i] - v) * u);
const pulse = (u, rise, fall) => (u <= 0 ? 0 : u < rise ? ease(u / rise) : Math.exp(-(u - rise) / fall));

// A place on the road for the lab: a vista turnout (no guardrail), nearly straight and level over the room, no tight bend
// just past the door, the ground everywhere under the floor. s is the rear tandem's arc length. (The road's turnouts are
// mostly on bends: the first that fits is about 22 km in.)
export function findMark(road, lane, from = 6000) {
  const fits = (s) => {
    const a = s + LAB_X + ROOM.x0 - 6, b = s + LAB_X + ROOM.x1 + 6;
    road.ensure(b + 400);
    for (let x = a; x <= b; x += 2) if (road.guard(x) > 1e-4 || road.turnout(x) < 0.9 || Math.abs(road.curvature(x)) > 1 / 1000) return false;
    for (let x = b; x < b + 200; x += 5) if (Math.abs(road.curvature(x)) > 1 / 300) return false;
    const ea = road.elevation(a), eb = road.elevation(b);
    if (Math.abs(eb - ea) / (b - a) > 0.008) return false;
    for (let x = a; x <= b; x += 2) if (Math.abs(road.elevation(x) - ea - ((eb - ea) * (x - a)) / (b - a)) > 0.15) return false;
    for (let x = a; x <= b; x += 4) for (let z = ROOM.z0; z <= ROOM.z1; z += 2) {
      const d = lane + z;
      if (groundAt(road, x, d) > road.elevation(x) + road.bank(x) * d + 0.005) return false;
    }
    return true;
  };
  for (let s = from; s < from + 100000; s += 8) if (fits(s)) return s;
  throw new Error('no place on the road for the lab');
}

export function createBreakout(L) {
  const { road, drv, rig, camera, timeline, post, renderer, scene } = L;
  const lane = drv.laneAt(0);
  const s0 = findMark(road, lane);
  const st = drv.st;

  // ---- the lab's frame on the road: origin on the road surface under the parked truck's model origin ----
  const fr = {}, xyz = [0, 0, 0];
  road.ensure(s0 + 400);
  road.frame(s0 + LAB_X, fr);
  road.placeAt(fr, lane, 0, xyz);
  const psi0 = fr.psi, c0 = Math.cos(psi0), sn0 = Math.sin(psi0);
  const lab0 = { x: xyz[0], y: road.elevation(s0 + LAB_X) + road.bank(s0 + LAB_X) * lane, z: xyz[2] };
  const toWorld = (x, y, z) => [lab0.x + c0 * x + sn0 * z, lab0.y + y, lab0.z - sn0 * x + c0 * z];
  const toLab = (wx, wz) => { const dx = wx - lab0.x, dz = wz - lab0.z; return [dx * c0 - dz * sn0, dx * sn0 + dz * c0]; };
  const surfY = (s, d) => road.elevation(s) + road.bank(s) * d;
  const roadAt = (x, z) => { const [wx, , wz] = toWorld(x, 0, z); return road.project(wx, wz, s0 + LAB_X + x); };
  const e = new THREE.Euler(0, 0, 0, 'YZX'), qRoomInv = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -psi0);
  function tilePose(x, z) {
    const { s, d } = roadAt(x, z), f = road.frame(s, {}), w = road.placeAt(f, d, surfY(s, d), [0, 0, 0]);
    const [lx, lz] = toLab(w[0], w[2]);
    const q = new THREE.Quaternion().setFromEuler(e.set(-Math.atan(road.bank(s)), f.psi, Math.atan(road.grade(s))));
    return { p: new THREE.Vector3(lx, w[1] - lab0.y, lz), q: qRoomInv.clone().multiply(q) };
  }
  const surf = (x, z) => { const { s, d } = roadAt(x, z); return surfY(s, d) - lab0.y; };
  const ground = (x, z) => { const { s, d } = roadAt(x, z); return groundAt(road, s, d) - lab0.y; };

  // ---- the truck's size, from the rig at rest (tractor origin = lab x -2.55, trailer origin = lab (-2.55, 1.226)) ----
  const box = new THREE.Box3();
  const restBox = (g) => {
    const p = g.position.clone(), q = g.quaternion.clone();
    g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true);
    box.setFromObject(g, true);
    g.position.copy(p); g.quaternion.copy(q); g.updateMatrixWorld(true);
    return box.clone();
  };
  const tb = restBox(rig.tractor), rb = restBox(rig.trailer);
  const bumperX = tb.max.x - LAB_X, rearX = rb.min.x - LAB_X;
  const stacks = findStacks(rig);

  // ---- the launch: constant push to the door, a lesser one after, then cruise; the bumper meets the door on the drums ----
  const D = ROOM.x1 - bumperX, t1 = Math.sqrt((2 * D) / A1), vI = A1 * t1, t2 = (VMAX - vI) / A2;
  const dist = (t) => {
    if (t <= 0) return 0;
    if (t < t1) return 0.5 * A1 * t * t;
    const u = t - t1;
    return u < t2 ? D + vI * u + 0.5 * A2 * u * u : D + vI * t2 + 0.5 * A2 * t2 * t2 + VMAX * (u - t2);
  };
  const speed = (t) => (t <= 0 ? 0 : t < t1 ? A1 * t : Math.min(VMAX, vI + A2 * (t - t1)));
  const T = { ...BEATS, musicStart: onSong(SONG.start), revs: SONG.revs.map(onSong), impact: onSong(SONG.drums) };
  T.launch = T.impact - t1;
  T.side = T.revs[1]; // S2b: side-on, cut on the second rev (the first is seen from in front, in the beams)
  T.s3 = T.launch + Math.min(1.3, t1 - 0.75); // S3: behind on the land side, the door ahead, before the bumper reaches it
  T.out = onSong(SONG.out); // S4: outside, cut on the bar after the impact
  // the whip: as the cab comes level with the S4 camera it turns away fast, the picture smears, and the drive's chase
  // camera comes in still turning, on the full groove's first downbeat (the camera's place along the road is set for it)
  T.cutover = onSong(SONG.whip);
  const S4 = { z: 11.5, h: 3.0, v: 1.5 };
  S4.x0 = bumperX + dist(T.cutover - T.launch) - 3 + 6 - S4.v * (T.cutover - T.out);
  const WHIP_IN = 0.2, WHIP_OUT = 0.45;
  T.handover = T.cutover + WHIP_OUT;
  const after = (tr) => {
    const t = T.impact + tr, b = bumperX + dist(t - T.launch);
    return { bumper: b, rear: b - (bumperX - rearX), cam: camLab(t).pos[0] };
  };

  // ---- the room, smoke and dust ----
  const room = createLabRoom({ tilePose, surf, ground, after, vImpact: vI, shared: L.look.shared });
  T.clear = T.impact + Math.max(...room.pieces.map((p) => p.t0 + p.life)) + 0.05; // the last piece is gone: hide the room
  const puffs = createPuffs();
  room.group.add(puffs.mesh);
  const holder = room.group;
  holder.rotation.y = psi0;
  scene.add(holder);
  schedulePuffs();

  // ---- light: the lab's key, fill and sky light (turned to the lab's frame) dim with the banks; in the dark only the
  // daylight at the door (in the room's shader and in what the truck reflects), then the beams' light thrown back off
  // the floor and the door as a faint sky light; after the impact the sun ----
  const yaw = (v) => new THREE.Vector3(c0 * v[0] + sn0 * v[2], v[1], -sn0 * v[0] + c0 * v[2]);
  const keyDir = yaw([13, 22, 14]).normalize(), fillDir = yaw([-20, 9, -16]).normalize();
  const KEY_D = Math.hypot(13, 22, 14), keyTarget = [-17, 0, 0];
  const darkEnv = darkRoomEnvironment(renderer);
  const hl = createHeadlights(rig, camera, post.composer);
  const chromeI = new Map(rig.chrome.map((m) => [m, m.envMapIntensity]));

  // each bank: on until its moment, then out (the tubes' glow dies in a tenth of a second)
  const bank = (t, i) => (t < T.off[i] ? 1 : Math.exp(-(t - T.off[i]) / 0.07));
  const banks = (t) => (bank(t, 0) + bank(t, 1) + bank(t, 2) + bank(t, 3)) / 4;
  // the high beams: they strike hard (a flicker as they catch), and the haze they light thickens with the exhaust
  const beamAt = (t) => (t < T.beams ? 0 : t < T.beams + 0.035 ? 1 : t < T.beams + 0.07 ? 0.35 : 1) * (t < T.handover ? 1 : 0);
  const hazeAt = (t) => (0.045 + 0.035 * ss(T.catch, T.beams + 2, t) + 0.025 * ss(T.launch, T.launch + 1, t)) * (1 - ss(T.impact, T.impact + 0.5, t));

  // ---- the shots (lab coordinates) ----
  const SIL = { pos: [-3, 0.55, 2.9], aim: [16, 1.3, -1], fov: 42 }; // low behind the cab's side: its outline against the door
  function camLab(t) {
    if (t < T.ignite) {
      const u = ease(t / T.off[0]), v = ease((t - T.off[0]) / 2.1), w = Math.max(0, t - T.off[0] - 2.1);
      const pos = lerp3(lerp3(HOME.pos, [10.6, 11.6, 24.9], u), SIL.pos, v), aim = lerp3(lerp3(HOME.target, [-7.6, 2.4, 0], u), SIL.aim, v);
      pos[0] += 0.12 * w; // a slow creep in the dark
      return { pos, aim, fov: 30 + (SIL.fov - 30) * v };
    }
    if (t < T.side) {
      // low in front: the starter, the engine catching, the beams striking into the lens
      const u = ease((t - T.ignite) / (T.side - T.ignite));
      return { pos: lerp3([12.9, 0.95, -4.7], [12.3, 0.9, -4.3], u), aim: lerp3([1.8, 2.05, 0.3], [2.2, 2.15, 0.3], u), fov: 34 };
    }
    if (t < T.s3) {
      // side-on: the beams across the dark room to the door; from the launch the camera turns with the cab
      const u = ease((t - T.side) / (T.s3 - T.side)), b = bumperX + dist(t - T.launch), k = ss(T.launch, T.launch + 0.9, t);
      return { pos: [8.4 + 1.2 * u, 1.3, 12.5 - 0.4 * u], aim: [7.6 + (b + 3 - 7.6) * k, 2.0, 0], fov: 55 };
    }
    if (t < T.out) {
      const d = dist(t - T.launch), u = ease((t - T.launch) / (T.out - T.launch));
      const b = bumperX + d;
      return { pos: [-21 + 0.42 * d, 1.05 + 0.75 * u, -6.5 + 1.4 * u], aim: [Math.min(b + 7, 34), 2.2 - 0.1 * u, -1.2 + 0.4 * u], fov: 40 };
    }
    const u = t - T.out, x = S4.x0 + S4.v * u, b = bumperX + dist(t - T.launch);
    return { pos: [x, S4.h + 0.2 * u, S4.z], aim: [b - 3.5, 1.9, 0.2], fov: 38, ground: true };
  }

  // ---- the engine: revs and level for each story moment (the drive's own revs take over at the hand-over) ----
  const REV = [[T.revs[0], 1380, 0.12, 0.3], [T.revs[1], 1850, 0.2, 9]];
  function engineAt(t) {
    if (t < T.catch) return [IDLE_RPM, 0];
    const u = t - T.catch;
    let rpm = 760 + 1000 * pulse(u, 0.22, 0.4), gain = 0.5 + 0.5 * pulse(u, 0.05, 0.9);
    for (const [at, peak, rise, fall] of REV) {
      const p = t < T.launch ? pulse(t - at, rise, fall) : 0;
      rpm += (peak - 760) * p; gain += 0.3 * p;
    }
    if (t >= T.launch) {
      const hold = Math.exp(-(t - T.launch) / 0.25);
      rpm = Math.max(revs(speed(t - T.launch)), 760 + (1850 - 760) * hold);
      gain = t < T.impact + 1 ? 0.9 : 0.6;
    }
    return [rpm, gain];
  }
  const rockAt = (t) => {
    if (t < T.catch) return 0;
    let r = 0.011 * Math.exp(-(t - T.catch) * 2.2) * Math.sin(2 * Math.PI * 2.1 * (t - T.catch));
    for (const [at, , , ] of REV) if (t > at && t < T.launch + 0.5) r += 0.006 * Math.exp(-(t - at) * 2.6) * Math.sin(2 * Math.PI * 2.1 * (t - at));
    return r + 0.0007 * (engineAt(t)[0] / IDLE_RPM) * Math.sin(t * 2 * Math.PI * 11);
  };
  const nodAt = (t) => (t < T.impact ? 0 : 0.02 * Math.exp(-(t - T.impact) * 5) * Math.sin(2 * Math.PI * 1.6 * (t - T.impact)));

  // ---- the sound: one score (audio.js plays it on the page and mixes it for the film) ----
  const score = {
    cues: [
      ...T.off.map((at) => ({ buf: 'clunkOff', at, gain: 0.95 })),
      { buf: 'starter', at: T.ignite, gain: 0.55 },
      { buf: 'catch', at: T.catch, gain: 1 },
      { buf: 'roar', at: T.catch + 0.02, gain: 1 },
      { buf: 'roar', at: T.revs[0], gain: 0.45 },
      { buf: 'roar', at: T.revs[1], gain: 0.6 },
      { buf: 'roar', at: T.launch, gain: 0.9 },
      { buf: 'impact', at: T.impact, gain: 1, bus: 'punch' },
      { buf: 'debris', at: T.impact + 0.3, gain: 0.9 },
      { buf: 'whoosh', at: T.cutover - 0.15, gain: 0.8 },
    ],
    loops: [
      { name: 'hum', buf: 'hum', at: 0, until: T.off[3] + 0.4, curve: (t) => [1, 0.16 * banks(t)] },
      { name: 'engine', buf: 'engine', at: T.catch, until: T.handover, curve: (t) => { const [rpm, g] = engineAt(t); return [Math.max(0.5, rpm / IDLE_RPM), g]; } },
    ],
    // the effects in front until the song comes in, then under it as it gains weight: it starts quiet (bar 1 about
    // -28 dB), the kick comes in at the impact, full level from the cutover
    duck: [[0, 1], [T.musicStart, 1], [T.side, 0.8], [T.impact, 0.55], [T.cutover, MIX.duck]],
    music: { at: T.musicStart },
  };
  const sounds = makeSounds();

  // ---- state for one frame at story time t ----
  const flash = (t) => (t < T.impact ? 0 : t < T.impact + 0.06 ? (t - T.impact) / 0.06 : Math.exp(-(t - T.impact - 0.06) / 0.2));
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), dirNow = new THREE.Vector3(), aimV = new THREE.Vector3();
  const white = new THREE.Color(1, 1, 1);
  const toRender = (p, o, out = tmp) => { const w = toWorld(...p); return out.set(w[0] - o.x, w[1], w[2] - o.z); };
  let lastQ = null, envNow = null;

  function lightsFor(t, o, lab, beam) {
    const k = ss(T.impact + 0.05, T.impact + 0.75, t), { sun, hemi, fill } = L, dark = 1 - lab;
    dirNow.copy(keyDir).lerp(L.sd, k).normalize();
    sun.color.copy(white).lerp(L.sunC, k);
    sun.intensity = 2.5 * lab * (1 - k) + L.SUN_I * k;
    hemi.intensity = (0.5 * lab + 0.012 * dark + 0.05 * beam) * (1 - k);
    fill.intensity = 0.6 * lab * (1 - k);
    fill.position.copy(fillDir).multiplyScalar(30).add(rig.tractor.position);
    fill.target.position.copy(rig.tractor.position);
    fill.updateMatrixWorld(); fill.target.updateMatrixWorld();
    opened = ss(T.impact, T.impact + 1.4, t);
    setEnv(t >= T.impact + 0.12 ? 'sky' : lab > 0.02 ? 'lab' : 'dark', lab);
    if (t < T.impact + 0.1) {
      // the lab's own shadow: same texel size, softness and bias, centred where the lab centres it
      const cam = sun.shadow.camera;
      Object.assign(cam, { left: -64, right: 64, top: 36, bottom: -36, near: 1, far: 70 });
      cam.updateProjectionMatrix();
      Object.assign(sun.shadow, { radius: 5, bias: -0.0004, normalBias: 0.02 });
      const c = toRender([keyTarget[0] + dist(t - T.launch), 0, 0], o, tmp2);
      sun.target.position.copy(c);
      sun.position.copy(c).addScaledVector(dirNow, KEY_D);
      sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
      L.shadowLocked = true;
    } else {
      sun.shadow.radius = 2;
      sun.shadow.bias = -0.0002;
      L.shadowLocked = false;
      L.lightDir.copy(dirNow);
    }
  }
  // what the paint and the chrome reflect: the lab's studio (dimming with the banks), the dark room, then the sky. The
  // room has its own (the dark room's is all door, which would light every wall as if it faced it).
  const roomMat = room.material;
  roomMat.envMap = L.labEnv;
  roomMat.envMapRotation.set(0, psi0, 0);
  let opened = 1; // the sky reaches into the room as it comes apart
  function setEnv(mode, lab = 1) {
    roomMat.envMapIntensity = mode === 'sky' ? 0.6 * opened : lab;
    if (mode === 'lab') {
      scene.environmentIntensity = lab;
      for (const m of rig.chrome) m.envMapIntensity = chromeI.get(m) * lab;
    }
    if (mode === envNow) return;
    envNow = mode;
    scene.environment = mode === 'sky' ? L.skyEnv : mode === 'dark' ? darkEnv : L.labEnv;
    roomMat.envMap = mode === 'sky' ? L.skyEnv : L.labEnv;
    roomMat.envMapRotation.set(0, mode === 'sky' ? 0 : psi0, 0);
    scene.environmentIntensity = mode === 'sky' ? 0.6 : mode === 'dark' ? 1 : lab;
    scene.environmentRotation.set(0, mode === 'sky' ? 0 : psi0, 0);
    for (const m of rig.chrome) {
      m.envMap = mode === 'lab' ? rig.chromeEnv.get(m) : null;
      m.envMapIntensity = chromeI.get(m) * (mode === 'lab' ? lab : 1);
      m.envMapRotation.set(0, mode === 'sky' ? 0 : psi0, 0);
    }
  }

  // ---- the truck on its mark, and after the launch on the road ----
  function truckTo(t, o) {
    drv.reset(s0, 0);
    st.wander = 0;
    st.t = 0;
    st.roll = st.rollR = st.pitchB = 0;
    if (t > T.launch) {
      drv.launch(VMAX, t1 + t2, speed, dist);
      const n = Math.ceil((t - T.launch) * 120);
      for (let i = 0; i < n; i++) drv.step((t - T.launch) / n);
    }
    st.rock = rockAt(t);
    st.nod = nodAt(t);
    drv.place(o);
  }

  const labLamp = new THREE.Vector3();
  function frame(t, dt, o) {
    // the truck
    if (t <= T.launch || stepped === null) truckTo(t, o);
    else {
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      for (let i = 0; i < n; i++) drv.step(dt / n);
      st.rock = rockAt(t);
      st.nod = nodAt(t);
      drv.place(o);
    }
    stepped = t > T.launch ? t : null;
    // the room and the air
    holder.position.set(lab0.x - o.x, lab0.y, lab0.z - o.z);
    holder.visible = t < T.clear;
    const lab = banks(t), beam = beamAt(t), u = room.uniforms, reveal = ss(T.reveal[0], T.reveal[1], t);
    u.uT.value = t - T.impact;
    u.uStruck.value.setScalar(reveal);
    u.uLights.value.set(bank(t, 0), bank(t, 1), bank(t, 2), bank(t, 3));
    u.uLit.value = lab;
    u.uGlow.value = 1;
    u.uDaylight.value = (1 - lab) * (1 - ss(T.impact, T.impact + 0.3, t)) * (1 - 0.6 * beam);
    u.uTruckX.value = dist(t - T.launch);
    u.uShade.value = 1 - ss(T.impact, T.impact + 0.3, t);
    // the day comes in through the broken door only, at first (it weighs the daylight, so the dark before is untouched)
    u.uClosed.value = ss(T.impact + 0.05, T.impact + 0.75, t) * (1 - ss(T.impact + 0.2, T.impact + 1.6, t));
    u.uPour.value = 1.1 * ss(T.impact, T.impact + 0.12, t) * (1 - ss(T.impact + 0.8, T.impact + 2.2, t));
    renderer.getDrawingBufferSize(u.uRes.value);
    puffs.uniforms.uT.value = t;
    puffs.uniforms.uLight.value.copy(white).multiplyScalar(0.95 * Math.max(lab, 0.05)).lerp(L.sunC, 0.6 * ss(T.impact, T.impact + 0.8, t));
    // the picture: the lab's own look first, the drive's grade as the room is revealed; the camera opens up in the dark and
    // stops down for the beams; the flash of daylight at the impact
    const f = flash(t), k = ss(T.impact + 0.05, T.impact + 0.75, t);
    post.grade.uniforms.uMix.value = reveal;
    post.grade.uniforms.uGrain.value = 0.022 * reveal;
    post.bloom.strength = 0.22 * reveal + 0.3 * beam * (1 - k) + 0.9 * f;
    renderer.toneMappingExposure = (1 + 0.6 * ss(T.off[3], T.ignite + 0.5, t) * (1 - ss(T.beams, T.beams + 0.5, t))) * (1 + 0.75 * f);
    lightsFor(t, o, lab, beam);
    // the lamps: markers with the ignition, the headlights' lenses blazing with the beams
    rig.lampOn(t >= T.catch);
    if (t >= T.catch) {
      rig.lamp('veh-marker-lights', 0.6 + 0.4 * k);
      rig.lamp('veh-rear-lights', 0.12 + 0.88 * k);
      hl.lens(beam > 0 ? 1 + 14 * beam * (1 - k) : 0);
    }
    hl.set({ beam, haze: hazeAt(t), glare: beam * (1 - k), t, aspect: post.grade.uniforms.uAspect.value });
    const done = cameraAt(t, dt, o);
    hl.prepare();
    // the smoke in the beams (lab coordinates)
    const pu = puffs.uniforms;
    pu.uBeam.value = 1.6 * beam * (1 - k);
    holder.updateMatrixWorld();
    hl.lampsWorld.forEach((w, i) => {
      pu.uBeamA.value[i].copy(holder.worldToLocal(labLamp.copy(w)));
      pu.uBeamD.value[i].copy(hl.axesWorld[i]).applyAxisAngle(tmp.set(0, 1, 0), -psi0);
    });
    return done;
  }
  let stepped = null, handed = false, shot = 0;
  const UP = new THREE.Vector3(0, 1, 0);

  // camera: the shot at t, a shake after the impact (trauma squared, after Eiserloh, GDC 2016 "Juicing your cameras
  // with math"), and from the cutover a blend into the drive's own chase camera with a smear while it whips round
  function cameraAt(t, dt, o) {
    const s = camLab(t);
    toRender(s.pos, o, camera.position);
    if (s.ground) camera.position.y = Math.max(camera.position.y, L.groundUnder(camera.position.x, camera.position.z) + S4.h);
    toRender(s.aim, o, aimV);
    if (t >= T.out) aimV.copy(rig.tractor.position).addScaledVector(tmp.set(Math.cos(st.psiT), 0, -Math.sin(st.psiT)), 1.5).setY(rig.tractor.position.y + 1.9);
    const trauma = t < T.impact ? 0 : Math.max(0, 1 - (t - T.impact) / 1.4) ** 2;
    if (trauma > 0) {
      const a = 0.22 * trauma;
      camera.position.x += a * noise1(t * 23 + 1); camera.position.y += a * noise1(t * 21 + 5); camera.position.z += a * noise1(t * 19 + 9);
    }
    camera.lookAt(aimV);
    if (trauma > 0) camera.rotateZ(0.05 * trauma * noise1(t * 17 + 3));
    if (Math.abs(camera.fov - s.fov) > 1e-3) { camera.fov = s.fov; camera.updateProjectionMatrix(); }
    if (t >= T.cutover - WHIP_IN && t < T.cutover) {
      const k = (t - T.cutover + WHIP_IN) / WHIP_IN;
      camera.rotateOnWorldAxis(UP, -0.65 * k * k * k);
    } else if (t >= T.cutover) {
      if (!handed) {
        L.director.next('chase');
        L.director.state.side = 1;
        handed = true;
      }
      L.director.update(drv, L.world.origin, Math.min(dt, 0.1)); // the drive's chase camera, arriving still turning
      const k = Math.min(1, (t - T.cutover) / WHIP_OUT);
      camera.rotateOnWorldAxis(UP, 0.5 * (1 - k) ** 3);
    }
    // the smear follows how fast the view turns (not across a plain cut: only the whip into the chase smears)
    camera.updateMatrixWorld();
    const shotNow = t < T.ignite ? 1 : t < T.side ? 2 : t < T.s3 ? 6 : t < T.out ? 3 : t < T.cutover ? 4 : 5;
    if (shotNow !== shot && shotNow !== 5) lastQ = null;
    shot = shotNow;
    let smear = 0;
    if (lastQ && dt > 0) smear = Math.min(0.08, (2 * Math.acos(Math.min(1, Math.abs(lastQ.dot(camera.quaternion))))) / dt * 0.006);
    lastQ = (lastQ || new THREE.Quaternion()).copy(camera.quaternion);
    post.grade.uniforms.uSmear.value.set(smear > 0.012 ? smear : 0, 0);
    return t >= T.handover;
  }

  // ---- smoke and dust, scheduled once (lab coordinates) ----
  function schedulePuffs() {
    const r = rng(77);
    const at = (t) => dist(t - T.launch);
    // the engine catching: black coughs from the stacks, a thin idle haze, a burst on each rev; a dense burst at the launch
    for (const [x, y, z] of stacks) {
      const grey = () => { const g = 0.09 + 0.08 * r(); return [g, g, g * 1.04]; };
      for (let i = 0; i < 30; i++) puffs.add([x, y + 0.1, z], [-1 + 1.2 * r(), 2 + 3 * r(), 1.2 * (r() - 0.5)], 2.2, T.catch + 0.02 + i * 0.022, 1.6 + 1.4 * r(), 0.15, 1.2 + 1.2 * r(), grey(), 0.26);
      for (let t = T.catch + 0.7; t < T.launch; t += 0.12) puffs.add([x, y + 0.1, z], [-0.3, 1 + r(), 0.3 * (r() - 0.5)], 1.2, t, 1.8, 0.1, 1.0, [0.2, 0.2, 0.21], 0.06);
      for (const rv of T.revs) for (let i = 0; i < 10; i++) puffs.add([x, y + 0.1, z], [-0.8 + r(), 2 + 2.5 * r(), r() - 0.5], 2, rv + 0.04 + i * 0.025, 1.4 + r(), 0.12, 1 + r(), grey(), 0.18);
      for (let i = 0; i < 30; i++) {
        const t = T.launch + i * 0.03, g = 0.2 + 0.12 * r();
        puffs.add([x + at(t), y + 0.1, z], [-1.5 - 3 * r(), 1.5 + 3.5 * r(), 3 * (r() - 0.5)], 1.6, t, 1.2 + r(), 0.12, 1.0 + 1.4 * r(), [g, g, g * 1.03], 0.1);
      }
    }
    // the drive wheels biting
    for (let i = 0; i < 30; i++) {
      const t = T.launch + 0.05 + i * 0.035, side = i % 2 ? 1.25 : -1.25;
      puffs.add([-3.1 + at(t), 0.35, side], [-1.5 - r(), 0.6 + r(), side * (0.8 + r())], 1.2, t, 1.6, 0.4, 2.4, [0.7, 0.7, 0.72], 0.28);
    }
    // the door going: a wall of dust blown out with the truck, some drawn back in
    for (let i = 0; i < 110; i++) {
      const z = (r() - 0.5) * 16, y = r() * 7.5, out = r() < 0.8;
      puffs.add([ROOM.x1 + (out ? 0.5 : -0.5), y, z], out ? [5 + 9 * r(), 1.5 * (r() - 0.3), (z / 8) * (3 + 4 * r())] : [-1.5 - 2 * r(), 0.3, 0.6 * (r() - 0.5)],
        1.1, T.impact + r() * 0.2, 2 + 1.5 * r(), 0.8, 4 + 3 * r(), [0.78, 0.75, 0.7], 0.42);
    }
    // the room coming down: dust where the walls and the ceiling land
    for (let i = 0; i < 150; i++) {
      const side = r(), x = ROOM.x0 + r() * (ROOM.x1 - ROOM.x0);
      const z = side < 0.4 ? ROOM.z0 - 1 : side < 0.8 ? ROOM.z1 + 1 : ROOM.z0 + r() * (ROOM.z1 - ROOM.z0);
      const t = T.impact + 0.9 + (ROOM.x1 - x) / 12 + 0.6 * r();
      puffs.add([x, 0.6 + r(), z], [2 * (r() - 0.5), 0.6, 2 * (r() - 0.5)], 0.8, t, 2.2 + r(), 1.5, 6 + 3 * r(), [0.8, 0.78, 0.74], 0.3);
    }
  }

  function setMoments() {
    T.off.forEach((l, i) => timeline.set(`off${i}`, l));
    for (const k of ['ignite', 'catch', 'beams', 'launch', 'impact']) timeline.set(k, T[k]);
    timeline.set('crumble', T.impact + 0.3);
    timeline.set('cutover', T.cutover - 0.15);
    timeline.set('drive', T.handover);
  }

  return {
    T, s0, room, puffs, lab0, psi0, bumperX, rearX, vImpact: vI, stacks, sounds, score, headlights: hl, darkEnv,
    toWorld, toLab, camLab, dist, speed, engineAt, setMoments, frame, truckTo,
    // the film's soundtrack: the same score the page plays, mixed offline (song: the decoded track)
    async soundtrack(secs, song) { return toWav(await mixScore(await sounds, score, secs, song)); },
    reset() { stepped = null; lastQ = null; envNow = null; handed = false; shot = 0; },
    // after the hand-over: the room's pieces go on falling and fading on the story clock until the last is gone, then the
    // room is hidden; true once it is
    ruin(t, o) {
      holder.position.set(lab0.x - o.x, lab0.y, lab0.z - o.z);
      holder.visible = t < T.clear;
      room.uniforms.uT.value = t - T.impact;
      puffs.uniforms.uT.value = t;
      return !holder.visible;
    },
    restoreEnv() {
      envNow = null;
      for (const m of rig.chrome) { m.envMapRotation.set(0, 0, 0); m.envMapIntensity = chromeI.get(m); }
      scene.environmentRotation.set(0, 0, 0);
      hl.set({});
    },
  };
}

// The dark room as the paint and chrome see it: black, with the line of daylight under the door ahead (+x, low), the row
// of small windows above it and a faint warm floor in front of it (the same dome as the lab's studio, rendered once).
function darkRoomEnvironment(renderer) {
  const sc = new THREE.Scene();
  sc.add(new THREE.Mesh(new THREE.SphereGeometry(50, 96, 48), new THREE.ShaderMaterial({
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float az = atan(d.z, d.x), el = asin(clamp(d.y, -1., 1.));
        float door = smoothstep(.5, .44, abs(az));
        vec3 day = vec3(1., .8, .56), c = vec3(.0012);
        c += day * 7. * door * exp(-pow((el + .155) / .012, 2.));
        c += day * 2.2 * door * smoothstep(.003, 0., abs(el - .19) - .018) * step(.25, fract(az * 9.));
        c += day * .05 * door * smoothstep(-.12, -.45, el);
        gl_FragColor = vec4(c, 1.);
      }`,
    side: THREE.BackSide, depthWrite: false,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(sc, 0, 0.1, 100).texture;
  pmrem.dispose();
  sc.traverse((o) => o.isMesh && (o.geometry.dispose(), o.material.dispose()));
  return tex;
}

// the two exhaust stacks' tops (lab coordinates): the highest chrome on the tractor, one each side
function findStacks(rig) {
  const pts = { l: [], r: [] }, v = new THREE.Vector3();
  rig.sprungT.updateMatrixWorld(true);
  const inv = rig.tractor.matrixWorld.clone().invert();
  rig.sprungT.traverse((o) => {
    if (!o.isMesh || o.material.name !== 'veh-chrome') return;
    const p = o.geometry.attributes.position, m = inv.clone().multiply(o.matrixWorld);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      if (v.y > 3.6) (v.z < 0 ? pts.l : pts.r).push(v.toArray());
    }
  });
  const top = (list) => {
    if (!list.length) return null;
    const ymax = Math.max(...list.map((p) => p[1])), near = list.filter((p) => p[1] > ymax - 0.05);
    const c = near.reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]).map((x) => x / near.length);
    return [c[0] - LAB_X, c[1], c[2]];
  };
  return [top(pts.l), top(pts.r)].filter(Boolean);
}
