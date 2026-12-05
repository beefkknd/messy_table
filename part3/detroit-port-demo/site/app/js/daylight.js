// Time of day: the sun's true direction for the site, date and local time, with sky, ambient, exposure and bloom
// following the sun's height. `lampLevel` (0..1) switches lamps; `dark` (0..1) drives the colour theme.
import * as THREE from 'three';
import { sunPosition, localDay, sunTimes } from './solar.js';

// Keyed by sun elevation in degrees.
const STOPS = [
  { el: -18, top: '#060b18', horizon: '#121a2e', sun: '#9fb4ff', sunI: 0.1, hemiSky: '#2a3a63', hemiGround: '#121318', hemiI: 0.34, exposure: 1.18 },
  { el: -6, top: '#0d1631', horizon: '#2a2f4d', sun: '#9fb4ff', sunI: 0.12, hemiSky: '#33456f', hemiGround: '#17181d', hemiI: 0.36, exposure: 1.12 },
  { el: -1, top: '#1b2a52', horizon: '#c7764e', sun: '#ff8a50', sunI: 0.15, hemiSky: '#4a5784', hemiGround: '#28231f', hemiI: 0.4, exposure: 1.05 },
  { el: 3, top: '#38598f', horizon: '#eea36b', sun: '#ff9a5c', sunI: 0.55, hemiSky: '#8a90b2', hemiGround: '#5a5148', hemiI: 0.48, exposure: 1.0 },
  { el: 10, top: '#5a8ac6', horizon: '#f0d0aa', sun: '#ffc68e', sunI: 1.35, hemiSky: '#c3cde0', hemiGround: '#8f8778', hemiI: 0.6, exposure: 0.95 },
  { el: 25, top: '#6f9fd6', horizon: '#e0e7ed', sun: '#fff0dc', sunI: 1.95, hemiSky: '#d9e4f2', hemiGround: '#a7a091', hemiI: 0.68, exposure: 0.92 },
  { el: 60, top: '#78a8dc', horizon: '#e6edf2', sun: '#fff7ee', sunI: 2.15, hemiSky: '#dce7f4', hemiGround: '#a9a293', hemiI: 0.72, exposure: 0.92 },
];

const ca = new THREE.Color(), cb = new THREE.Color();
function sample(el) {
  let i = 0;
  while (i < STOPS.length - 2 && el > STOPS[i + 1].el) i++;
  const a = STOPS[i], b = STOPS[i + 1];
  const t = Math.min(1, Math.max(0, (el - a.el) / (b.el - a.el)));
  const out = {};
  for (const k of Object.keys(a)) {
    if (k === 'el') continue;
    out[k] = typeof a[k] === 'number' ? a[k] + (b[k] - a[k]) * t : ca.set(a[k]).lerp(cb.set(b[k]), t).clone();
  }
  return out;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function skyDome() {
  const uniforms = { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color() }, glow: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; uniform float glow; varying vec3 vDir;
      void main(){ float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.55));
        float s = max(dot(normalize(vDir), sunDir), 0.0); c += sunColor * (pow(s, 8.0) * 0.3 + pow(s, 600.0) * 1.4) * glow;
        if (vDir.y < 0.0) c = horizon; gl_FragColor = vec4(c, 1.0); }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(6000, 32, 16), mat);
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function createDaylight(stage, site) {
  const { scene, renderer, bloom } = stage;
  const { lat, lon } = site.meta.origin;
  const zone = site.meta.timezone || 'America/Detroit';
  const sun = new THREE.DirectionalLight('#ffffff', 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 10, far: 2600 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight('#ffffff', '#999999', 1);
  scene.add(hemi);
  const sky = skyDome();
  scene.add(sky.mesh);
  scene.fog = new THREE.Fog('#dfe6ec', 2200, 9000);

  let day = localDay(zone);
  let times = sunTimes(day, lat, lon);
  const listeners = [];
  const state = { minutes: day.nowMinutes, goal: day.nowMinutes, live: true, elevation: 0, azimuth: 0, lampLevel: 0, dark: 0, amount: 0, centre: new THREE.Vector3(-60, 0, 140) };
  const dir = new THREE.Vector3();
  let lastLamp = -1, lastDark = -1, anchor = { ms: Date.now(), minutes: day.nowMinutes };

  function placeSun() {
    sun.position.copy(state.centre).addScaledVector(dir, 1300);
    sun.target.position.copy(state.centre);
    sun.target.updateMatrixWorld();
  }

  function apply(force = false) {
    const { elevation, azimuth } = sunPosition(day.toDate(state.minutes), lat, lon);
    Object.assign(state, { elevation, azimuth });
    const look = sample(elevation);
    const lit = elevation > -2;
    const el = (Math.max(lit ? elevation : 35, 1.5) * Math.PI) / 180, az = ((lit ? azimuth : 200) * Math.PI) / 180;
    dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    placeSun();
    sun.color.copy(look.sun);
    sun.intensity = look.sunI;
    hemi.color.copy(look.hemiSky);
    hemi.groundColor.copy(look.hemiGround);
    hemi.intensity = look.hemiI;
    sky.uniforms.top.value.copy(look.top);
    sky.uniforms.horizon.value.copy(look.horizon);
    sky.uniforms.sunDir.value.copy(dir);
    sky.uniforms.sunColor.value.copy(look.sun);
    sky.uniforms.glow.value = lit ? 0.3 + smooth(20, 0, elevation) : 0;
    scene.fog.color.copy(look.horizon);
    renderer.toneMappingExposure = look.exposure;
    state.lampLevel = smooth(7, -3, elevation);
    state.dark = smooth(12, -8, elevation);
    state.amount = state.dark;
    bloom.strength = 0.05 + 0.55 * state.lampLevel;
    bloom.threshold = 3.0 - 2.0 * state.lampLevel;
    bloom.radius = 0.45;
    if (force || Math.abs(state.lampLevel - lastLamp) > 0.004 || Math.abs(state.dark - lastDark) > 0.004) {
      lastLamp = state.lampLevel;
      lastDark = state.dark;
      for (const fn of listeners) fn(state);
    }
  }

  return {
    state,
    sun,
    get times() {
      return times;
    },
    get day() {
      return day;
    },
    onChange: (fn) => listeners.push(fn),
    // Jump (slider) or glide (preset) to a local time in minutes; `live` keeps following the clock.
    setTime(minutes, { glide = false, live = false } = {}) {
      state.live = live;
      state.goal = ((minutes % 1440) + 1440) % 1440;
      if (!glide) {
        state.minutes = state.goal;
        apply();
      }
    },
    now() {
      day = localDay(zone);
      times = sunTimes(day, lat, lon);
      anchor = { ms: Date.now(), minutes: day.nowMinutes };
      this.setTime(day.nowMinutes, { glide: true, live: true });
    },
    track(x, z) {
      const gx = Math.round(x / 60) * 60, gz = Math.round(z / 60) * 60;
      if (gx === state.centre.x && gz === state.centre.z) return;
      state.centre.set(gx, 0, gz);
      placeSun();
    },
    tick(dt) {
      if (state.live) state.goal = Math.min(1439.9, anchor.minutes + (Date.now() - anchor.ms) / 60000);
      const d = state.goal - state.minutes;
      if (Math.abs(d) < 0.01) return;
      state.minutes += Math.sign(d) * Math.min(Math.abs(d), Math.max(0.05, Math.abs(d) * Math.min(1, dt * 3.2)));
      apply();
    },
    apply,
  };
}
