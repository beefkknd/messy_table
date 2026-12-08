// The lab view of the packed truck (see-through shell, its cargo inside) and the breakout into the live drive, cut down
// from the truck lab's inspect.js: no findings, no unpack, scan or view controls, no input. play.js runs it.
import * as THREE from 'three';
import { loadTruck, poseAt } from './inspect-data.js';
import { dressTruck, ghostMaterial } from './inspect-look.js';
import { followGoal, HOME } from './inspect-camera.js';
import { SONG } from './live/music.js';

const SONG_URL = new URL('../audio/run-the-coast-drums-b.mp3', import.meta.url);
const SONG_SECS = 196.5; // the file's length, used only if the song could not be decoded
const GHOST_BEAT = 320; // ms: the glass turns solid this long before the breakout starts (as on the lab page)

export function createStage(section) {
  section.innerHTML = '<div class="i-wrap"><div class="i-view ghost"><div class="i-canvas"></div></div></div>';
  const view = section.querySelector('.i-view'), host = section.querySelector('.i-canvas');
  const state = { T: 0, open: 0, ghost: true, markers: false }; // the truck stays packed and closed (T 0, shell down)

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // the sun is fixed: the shadow map is redrawn only when the truck changes (apply)
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 800);
  camera.position.copy(HOME.pos);
  const target = HOME.target.clone();
  const controls = { enabled: false, target }; // live.js switches the lab's orbit controls off and on; this page has none
  const hemi = new THREE.HemisphereLight('#eef6ff', '#8a94a6', 1.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffffff', 2.4);
  sun.position.set(-4, 22, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 18, bottom: -18, near: 1, far: 70 });
  sun.target.position.set(-17, 0, 0);
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 60).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.14 }));
  ground.position.set(-17, 0, 0);
  ground.receiveShadow = true;
  scene.add(ground);
  const glass = ghostMaterial('#a9d6ec', '#2ab4e2');

  let truck = null, look = null, ready = false, live = null, songBytes = null, audioCtx = null, trip = null, restarting = false, waking = false;

  async function load() {
    truck = await loadTruck();
    scene.add(truck.root);
    poseAt(truck, 0);
    look = dressTruck({ scene, renderer, truck, lights: { hemi, sun } });
    for (const n of truck.nodes.values()) {
      for (const o of n.meshes) {
        o.castShadow = o.receiveShadow = true;
        o.userData = { part: n.name, shell: n.shell, solid: o.material, plain: o.material, ghost: n.shell ? glass : null }; // plain: what the drive's rig copies
      }
    }
    songBytes = fetch(SONG_URL).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((e) => (console.warn('the music could not load:', e.message), null));
    ready = true;
    apply();
  }

  function apply() {
    poseAt(truck, state.T, state.open);
    renderer.shadowMap.needsUpdate = true;
    for (const n of truck.nodes.values()) {
      for (const m of n.meshes) {
        const g = state.ghost && m.userData.shell;
        m.material = g ? m.userData.ghost : m.userData.solid;
        m.castShadow = !g;
      }
    }
  }
  function setGhost(on) {
    state.ghost = on;
    view.classList.toggle('ghost', on);
    apply();
  }

  // ---- frame ----
  const clock = new THREE.Clock();
  const goal = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, clock.getDelta());
    if (live?.running) {
      if (waking) return; // the story waits for the song to resume rather than run on ahead of it
      if (!restarting && live.timeline.t >= songEnd()) replay();
      else return live.frame(dt);
    }
    if (!ready) return renderer.render(scene, camera);
    look.tick(dt, state, false);
    followGoal(truck, state, false, goal);
    const k = 1 - Math.exp(-dt * 1.6);
    camera.position.lerp(goal.pos, k);
    target.lerp(goal.target, k);
    camera.lookAt(target);
    renderer.render(scene, camera);
  }
  frame();

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(host);
  resize();

  // ---- the breakout, its end, and the replay ----
  // story time at which the song's last sample has played (the song starts at the breakout's musicStart)
  function songEnd() {
    const secs = live.audio.song?.duration ?? SONG_SECS;
    return live.breakout.T.musicStart + secs - SONG.start;
  }
  async function breakout() {
    if (trip || !ready) return;
    trip = { pos: camera.position.clone(), target: target.clone() };
    section.classList.add('leaving');
    live ??= await import('./live/live.js').then((m) => m.createLive({ renderer, truck, look, view, section, controls, labScene: scene, songBytes }));
    const prepared = live.prepare('breakout');
    if (audioCtx) prepared.then(() => live.audio.unlock(audioCtx));
    setGhost(false); // solid and plain in one beat
    await new Promise((r) => setTimeout(r, GHOST_BEAT));
    await prepared;
    await live.enter('breakout');
  }
  // the lab exactly as it was before the breakout: glass shell, home view
  function backToLab() {
    section.classList.remove('leaving');
    camera.position.copy(trip.pos);
    target.copy(trip.target);
    trip = null;
    setGhost(true);
  }
  async function replay() {
    restarting = true;
    live.exit();
    backToLab();
    try { await breakout(); } finally { restarting = false; }
  }

  // a hidden tab pauses the song, and with it the picture (it follows the song's clock); back in view, both go on
  document.addEventListener('visibilitychange', () => {
    if (!audioCtx || audioCtx.state === 'closed') return;
    if (document.hidden) {
      waking = true;
      audioCtx.suspend();
    } else {
      audioCtx.resume().then(() => live?.resync(), (e) => console.warn('sound did not resume:', e.message)).finally(() => (waking = false));
    }
  });

  return {
    ready: load().catch((err) => {
      console.error(err);
      throw err;
    }),
    // ctx: an AudioContext made inside the starting click (or allowed to start without one)
    async play(ctx) {
      audioCtx = ctx;
      await breakout();
    },
  };
}
