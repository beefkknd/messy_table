// Live: the truck out on an endless coast road (a code-built Highway 1 at golden hour), reached by the breakout
// (breakout.js: the lab becomes a room, the truck smashes out of it, the coast takes over). It shares the lab's renderer
// and the truck's materials but has its own scene, camera, lights and image chain, and leaves the lab as it found it.
import * as THREE from 'three';
import { sunDirection, installHaze, bakeSky, skyDome } from './sky.js';
import { createWorld } from './world.js';
import { loadCoastModels } from './coast-models.js';
import { bakeNoise2D } from './ground-mat.js';
import { createOcean } from './ocean.js';
import { createTruckRig, createDriver } from './truck-rig.js';
import { createDirector, KINDS } from './cameras.js';
import { createPost } from './post.js';
import { createTimeline } from './timeline.js';
import { createAudio, MIX } from './audio.js';
import { SONG } from './music.js';
import { createDust } from './dust.js';
import { groundAt } from './profile.js';
import { createMinimap } from './minimap.js';
import { createWheelBlur } from './wheel-blur.js';
import { revs, IDLE_RPM } from './sfx.js';

const START_S = 6000; // metres of road generated behind the start, so the cameras can look back
const CRUISE = 30; // m/s a jump into the drive starts at (the driver then takes it where the road allows)
const SUN_I = 4.2;
const SHADOW_MAP = 4096;
const CLEAR = 1.0; // the lowest any camera may be over the ground or the sea under it (m)
// the camera's white balance: sunlight on white paint comes out this colour (warm, but the trailer still reads white)
// (a camera balanced for daylight would leave it orange; one balanced to the sun would lose the golden hour)
const WB_SUN = [1, 0.69, 0.43];

const CSS = `
.j-inspect.live .i-bar, .j-inspect.live .i-note, .j-inspect.live .i-tip, .j-inspect.live .i-xstat, .j-inspect.live .i-steps,
.j-inspect.live .i-cards { display: none !important; }
/* the pins only all but vanish (opacity 0 would drop their drawn layers, and the browser redraws them a shade different),
   so they come back exactly as they left */
.j-inspect.live .i-pins, .j-inspect.live .i-leaders { opacity: 0.002 !important; }
`;

const frameOf = (fn) => new Promise((r) => requestAnimationFrame(() => r(fn?.())));

export async function createLive({ renderer, truck, look, view, section, controls, labScene, songBytes }) {
  const t0 = performance.now();
  const sd = sunDirection();
  installHaze(sd);
  const { sky, environment, sunColor } = bakeSky(renderer, sd);
  const sunC = sunColor.clone().multiplyScalar(1 / Math.max(sunColor.r, sunColor.g, sunColor.b));
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x000000, 1, 2); // switches the haze on for every material here (sky.js)
  scene.environment = environment;
  scene.environmentIntensity = 0.6;
  scene.add(skyDome(sky, sd, sunColor));

  const sun = new THREE.DirectionalLight(sunC, SUN_I);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  sun.shadow.bias = -0.0002;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  // the lab's sky light and fill, for the breakout's first seconds; dark in the drive
  const hemi = new THREE.HemisphereLight('#eef6ff', '#8a94a6', 0);
  const fill = new THREE.DirectionalLight('#dfe8ff', 0);
  scene.add(hemi, fill, fill.target);

  const noise = bakeNoise2D(renderer);
  const world = createWorld({ noise, models: await loadCoastModels() });
  scene.add(world.group);
  const ocean = createOcean(renderer, { sky, sd, sunE: sunC.clone().multiplyScalar(SUN_I) });
  scene.add(ocean.mesh);
  const rig = createTruckRig(truck);
  scene.add(rig.tractor, rig.trailer);
  const drv = createDriver(world.road, rig);
  const wheelBlur = createWheelBlur(renderer, rig);
  const dust = createDust();
  scene.add(dust.points);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.3, 45000);
  const director = createDirector({ camera, road: world.road, rig });
  const post = createPost(renderer, scene, camera, rig);
  {
    const g = [WB_SUN[0] / sunC.r, WB_SUN[1] / sunC.g, WB_SUN[2] / sunC.b], l = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
    post.wb.set(g[0] / l, g[1] / l, g[2] / l);
  }
  const timeline = createTimeline(), audio = createAudio(timeline);
  audio.setSongBytes(songBytes);
  timeline.on('drive', () => audio.cue('drive'));
  // straight into the drive: only the song, from the full groove
  const driveScore = { cues: [], loops: [], duck: [[0, MIX.duck]], music: { at: SONG.start - SONG.whip } };
  const minimap = createMinimap({ road: world.road });

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  // the corner map is in the page only while live: the lab comes back with exactly its own elements
  const mount = (on) => (on ? view.append(minimap.el) : minimap.el.remove());

  // ---- where the camera may be: over the ground (or the sea) under it, and never inside the truck ----
  function groundUnder(x, z) {
    const { s, d } = world.road.project(x + world.origin.x, z + world.origin.z, drv.st.s);
    return Math.max(groundAt(world.road, s, d), 0);
  }
  const boxes = (() => {
    const b = [], at = (g) => { const p = g.position.clone(), q = g.quaternion.clone(); g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(g, true).expandByScalar(0.5); g.position.copy(p); g.quaternion.copy(q); g.updateMatrixWorld(true); return bb; };
    b.push([rig.tractor, at(rig.tractor)], [rig.trailer, at(rig.trailer)]);
    return b;
  })();
  const inv = new THREE.Matrix4(), lp = new THREE.Vector3();
  // moves p (unless test) to the nearest allowed place; returns how far that is (m)
  function guardCam(p, test = false) {
    let moved = 0;
    for (const [g, bb] of boxes) {
      lp.copy(p).applyMatrix4(inv.copy(g.matrixWorld).invert());
      if (!bb.containsPoint(lp)) continue;
      const pen = [lp.x - bb.min.x, bb.max.x - lp.x, lp.y - bb.min.y, bb.max.y - lp.y, lp.z - bb.min.z, bb.max.z - lp.z];
      pen[2] = Infinity; // never push down, out through the floor
      const k = pen.indexOf(Math.min(...pen));
      moved = Math.max(moved, pen[k]);
      if (!test) {
        if (k === 0) lp.x = bb.min.x; else if (k === 1) lp.x = bb.max.x; else if (k === 3) lp.y = bb.max.y; else if (k === 4) lp.z = bb.min.z; else lp.z = bb.max.z;
        p.copy(lp.applyMatrix4(g.matrixWorld));
      }
    }
    const low = groundUnder(p.x, p.z) + CLEAR - p.y;
    if (low > 0) { moved = Math.max(moved, low); if (!test) p.y += low; }
    return moved;
  }
  director.setGuard(guardCam);

  // ---- the drive's start: the truck at speed (or standing, for the breakout) at arc length s ----
  function seek(s, v = CRUISE) {
    world.road.ensure(s + 7000);
    drv.reset(s, v);
    const sh = world.recentre(drv.st.K.x, drv.st.K.z);
    if (sh) director.shift(sh.dx, sh.dz);
    world.sync(s, Infinity);
    drv.place(world.origin);
    ocean.shore.update(scene, rig.tractor.position);
    dust.clear();
    director.next(director.state.kind); // a jump is a cut
    post.mb.cut();
  }
  const buildMs = performance.now() - t0;

  let was = null, running = false, manual = false, mode = 'drive', bo = null, prepared = null, filmCv = null;
  let score = null, buffers = null, syncLog = null;
  const size = new THREE.Vector2();
  let lastW = 0, lastH = 0, lastR = 0;
  function fit() {
    renderer.getSize(size);
    const r = renderer.getPixelRatio();
    if (size.x === lastW && size.y === lastH && r === lastR) return;
    [lastW, lastH, lastR] = [size.x, size.y, r];
    camera.aspect = size.x / size.y;
    camera.updateProjectionMatrix();
    post.setSize(size.x, size.y, r);
  }
  // the dust's size in pixels follows the field of view, which the framing changes from shot to shot
  const fitDust = () => dust.setScale((lastH * lastR) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));

  // the sun's shadow: a square around the truck sized by the shot, its centre snapped to whole texels (the breakout
  // places the lab's own shadow itself while shadowLocked)
  const L = { shadowLocked: false, lightDir: sd.clone() };
  const lx = new THREE.Vector3(), ly = new THREE.Vector3(), c = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function fitShadow() {
    if (L.shadowLocked) return;
    const dir = L.lightDir;
    lx.crossVectors(up, dir).normalize();
    ly.crossVectors(dir, lx);
    const half = mode === 'breakout' ? 40 : director.shadowSize, cam = sun.shadow.camera, texel = (2 * half) / SHADOW_MAP;
    if (cam.right !== half || cam.top !== half || cam.far !== 2000) {
      Object.assign(cam, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 2000 });
      cam.updateProjectionMatrix();
      sun.shadow.normalBias = texel * 2.5;
    }
    const f = rig.tractor.position;
    c.set(f.x - Math.cos(drv.st.psiT) * 6, f.y, f.z + Math.sin(drv.st.psiT) * 6);
    const a = Math.round(c.dot(lx) / texel) * texel, b = Math.round(c.dot(ly) / texel) * texel, z = c.dot(dir);
    c.copy(lx).multiplyScalar(a).addScaledVector(ly, b).addScaledVector(dir, z);
    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(dir, 900);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  // one frame; dt in seconds. budget: pieces of world built this frame (spread over frames)
  const shoreAt = new THREE.Vector3();
  const prof = { on: false, last: {} };
  let pt = 0, holeOpen = false, ruin = false;
  const mark = (name) => {
    if (!prof.on) return;
    const t = performance.now();
    prof.last[name] = +(t - pt).toFixed(2);
    pt = t;
  };
  function surroundings(budget) {
    const sh = world.recentre(drv.st.K.x, drv.st.K.z);
    if (sh) {
      director.shift(sh.dx, sh.dz);
      ocean.shore.shift(sh.dx, sh.dz);
      dust.shift(sh.dx, sh.dz);
      post.mb.shift(sh.dx, sh.dz);
    }
    mark('recentre');
    world.sync(drv.st.s, budget);
    mark('sync');
  }
  // dt: story seconds since the last frame (the timeline takes all of it, so it stays with the music; the drive's
  // physics and cameras take at most a tenth of a second at once)
  function advance(dt, budget = 2) {
    pt = performance.now();
    prof.last = {};
    timeline.tick(dt);
    if (mode === 'breakout') {
      surroundings(budget);
      const done = bo.frame(timeline.t, dt, world.origin);
      mark('breakout');
      if (done) handOver();
    } else {
      dt = Math.min(dt, 0.1);
      const cuts = director.state.n;
      post.mb.capture(); // where the camera and truck were, for this frame's motion blur
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      for (let i = 0; i < n; i++) drv.step(dt / n);
      drv.st.wander = Math.min(1, drv.st.wander + dt / 6);
      mark('drive');
      surroundings(budget);
      drv.place(world.origin);
      director.update(drv, world.origin, dt);
      if (director.state.n !== cuts || dt <= 0) post.mb.cut();
      mark('camera');
      // the broken lab finishes falling and fading, then is hidden; its ground fills again only once the truck is so far
      // on that nothing there is still kept (so nothing grows back in view)
      if (ruin && bo.ruin(timeline.t, world.origin)) ruin = false;
      if (holeOpen && !ruin && drv.st.s - bo.s0 > 3200) { world.props.setHole(null); holeOpen = false; }
      minimap.update(drv, world.origin, dt);
      // the engine (if the breakout started it): revs from the road speed, louder on the throttle, quieter off it
      const a = drv.st.a;
      audio.param('engine', { rate: revs(drv.st.v) / IDLE_RPM, gain: 0.4 + 0.32 * Math.min(1, Math.max(0, a / 1.2)) - 0.12 * Math.min(1, Math.max(0, -a / 2.6)) }, 0.12);
    }
    shoreAt.set(rig.tractor.position.x, 0, rig.tractor.position.z);
    if (shoreAt.distanceTo(ocean.shore.centre) > 900) ocean.shore.update(scene, shoreAt);
    mark('shore');
    world.props.uniforms.uEye.value.copy(camera.position);
    dust.tick(dt, rig, drv);
    wheelBlur.tick(drv, dt);
    fitShadow();
    world.tick(timeline.t, drv.st.s);
    ocean.tick(timeline.t, camera, world.origin);
    const sh2 = look?.shared;
    if (sh2) {
      sh2.uShell.value = 1;
      sh2.uClosed.value = 1;
      sh2.uAoRest.value = 1;
    }
  }
  // the breakout gives the picture to the drive's cameras
  function handOver() {
    mode = 'drive';
    post.mb.cut();
    section.classList.remove('breakout');
    director.state.active = true;
    ruin = true;
    minimap.show(true, bo.s0);
    audio.cue('drive');
  }

  // compile every program the drive will need now, not on the frame something first appears (a sign compiling mid-
  // drive cost an 11 ms frame). Kinds with no instances yet draw nothing, so count 1 for the compile; and the scene draws
  // into the image chain's HDR target, which is part of each program's key. The breakout compiles both of its looks
  // (the lab's environment, then the sky's).
  async function precompile() {
    const empty = [];
    scene.traverse((o) => o.isInstancedMesh && o.count === 0 && (empty.push([o, o.visible]), (o.count = 1), (o.visible = true)));
    const T = bo?.T, states = mode === 'breakout' ? [0, T.off[3] + 0.5, T.beams + 0.5, T.impact + 0.5, 0] : [null];
    for (const t of states) {
      if (t != null) { bo.reset(); bo.frame(t, 0, world.origin); }
      const was = renderer.getRenderTarget();
      renderer.setRenderTarget(post.composer.renderTarget1);
      const job = renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(was);
      await job;
      const mbWas = post.mb.pass.enabled;
      post.mb.pass.enabled = true; // the blur's program too, though the breakout only turns it on at the hand-over
      if (bo) bo.headlights.prepare();
      post.render(); // one real frame also builds the shadow pass's depth programs
      post.mb.pass.enabled = mbWas;
    }
    for (const [o, v] of empty) { o.count = 0; o.visible = v; }
    if (mode === 'breakout') bo.reset();
  }
  function render() {
    fit();
    fitDust();
    world.props.update(camera.position);
    post.mb.pass.enabled = mode === 'drive' && !post.mb.off;
    post.render();
    mark('render');
  }

  // Everything before the first frame: the world at the start, the breakout's room, the shaders. Spread over frames so
  // the lab's own animation (the truck closing up) keeps moving meanwhile.
  async function prepare(m = 'drive') {
    mode = m;
    if (m === 'breakout') {
      if (!bo) {
        const { createBreakout } = await import('./breakout.js');
        await frameOf();
        bo = createBreakout({ road: world.road, drv, rig, camera, timeline, audio, post, renderer, scene, director, world, look, sun, hemi, fill,
          sd, sunC, SUN_I, skyEnv: environment, labEnv: labScene.environment, groundUnder, get lightDir() { return L.lightDir; },
          set shadowLocked(v) { L.shadowLocked = v; } });
      }
      audio.loadSong(); // decoded off the main thread while the room comes up and the lights go out
      await bo.sounds;
      await frameOf();
      const r = bo.room, { x0, x1, z0, z1 } = r.bounds, sL = bo.s0 + 2.55, lane = drv.laneAt(0);
      world.props.setHole({ s0: sL + x0 - 4, s1: sL + x1 + 4, d0: lane + z0 - 3, d1: lane + z1 + 6 });
      holeOpen = true;
      ruin = false;
      seek(bo.s0, 0);
      drv.st.wander = 0;
    } else {
      if (holeOpen) { world.props.setHole(null); holeOpen = false; }
      ruin = false;
      if (bo) bo.room.group.visible = false;
      seek(START_S);
      drv.st.wander = 1;
    }
    await frameOf();
    lastW = 0;
    fit();
    if (m === 'breakout') { bo.setMoments(); timeline.seek(0); }
    await precompile();
    prepared = m;
  }

  const api = {
    scene, camera, world, drv, director, timeline, audio, rig, post, ocean, buildMs, prof, minimap, renderer, groundUnder, guardCam, wheelBlur,
    get running() { return running; },
    get mode() { return mode; },
    get breakout() { return bo; },
    prepare,
    // start (after prepare): 'breakout' plays the cut scene from the lab, 'drive' goes straight to the coast
    async enter(m = 'drive') {
      if (running) return;
      if (prepared !== m) await prepare(m);
      prepared = null;
      was = { tone: renderer.toneMapping, exp: renderer.toneMappingExposure, auto: renderer.shadowMap.autoUpdate, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.shadowMap.autoUpdate = true;
      renderer.setClearColor(0x000000, 1);
      controls.enabled = false;
      section.classList.add('live');
      mount(true);
      running = true;
      lastW = 0;
      if (m === 'breakout') {
        section.classList.add('breakout');
        director.state.active = false;
        minimap.show(false);
        bo.reset();
        timeline.seek(0);
      } else {
        director.state.active = true;
        for (const m2 of rig.chrome) m2.envMap = null; // chrome reflects the sky and the sea here, not the lab's room
        rig.lampOn(true);
        timeline.seek(0);
        timeline.set('drive', 0);
        minimap.show(true);
      }
      timeline.tick(0);
      fit();
      score = m === 'breakout' ? bo.score : driveScore;
      buffers = m === 'breakout' ? await bo.sounds : {};
      audio.play(score, buffers, 0); // silent unless the start click let the sound start
    },
    exit() {
      if (!running) return;
      running = false;
      section.classList.remove('live', 'breakout');
      director.state.active = false;
      controls.enabled = true;
      Object.assign(renderer, { toneMapping: was.tone, toneMappingExposure: was.exp });
      renderer.shadowMap.autoUpdate = was.auto;
      renderer.shadowMap.needsUpdate = true;
      renderer.setClearColor(was.clear, was.alpha);
      renderer.setRenderTarget(null);
      for (const m of rig.chrome) m.envMap = rig.chromeEnv.get(m);
      bo?.restoreEnv();
      scene.environment = environment;
      scene.environmentIntensity = 0.6;
      Object.assign(post.grade.uniforms.uMix, { value: 1 });
      post.grade.uniforms.uGrain.value = 0.022;
      post.grade.uniforms.uSmear.value.set(0, 0);
      post.bloom.strength = 0.22;
      Object.assign(L, { shadowLocked: false });
      L.lightDir.copy(sd);
      sun.color.copy(sunC);
      sun.intensity = SUN_I;
      Object.assign(sun.shadow, { bias: -0.0002, radius: 2 });
      hemi.intensity = fill.intensity = 0;
      if (bo) bo.room.group.visible = false;
      rig.lampOn(false);
      if (look?.shared) look.shared.uAoRest.value = 0;
      audio.stop();
      minimap.show(false);
      mount(false);
      mode = 'drive';
    },
    // called by the lab's frame loop while live (unless a harness drives the frames itself); while the sound plays the
    // story follows its clock, so a slow frame or a stalled tab cannot pull the picture off the music
    frame(dt) {
      if (manual) return;
      if (audio.anchored) {
        dt = Math.max(0, audio.storyNow() - timeline.t);
        audio.update();
      }
      advance(dt);
      render();
      if (syncLog) syncLog.push([+timeline.t.toFixed(4), audio.songPos(), +performance.now().toFixed(1)]);
    },
    // the sound back after its context was paused or not yet running: the score again from where the story is
    resync() {
      if (running && audio.running && !audio.anchored) audio.play(score, buffers, timeline.t);
    },
    // harness: per frame [story t, song position heard, ms], or null to stop
    logSync(on = true) { syncLog = on ? [] : null; return syncLog; },
    get syncLog() { return syncLog; },
    // harness: drive the frames from outside (stills, film, timing)
    hold(on = true) { manual = on; },
    // the canvas with the corner map drawn in (the film reads frames from the canvas, not the page)
    filmFrame(q = 0.92) {
      const src = renderer.domElement;
      filmCv ??= document.createElement('canvas');
      Object.assign(filmCv, { width: src.width, height: src.height });
      const g = filmCv.getContext('2d');
      g.drawImage(src, 0, 0);
      minimap.paint(g, src.width / view.clientWidth);
      return filmCv.toDataURL('image/jpeg', q);
    },
    // the state at breakout time t, without drawing (checks)
    pose(t) {
      timeline.seek(t);
      bo.reset();
      mode = 'breakout';
      advance(0, Infinity);
      return mode;
    },
    kinds: KINDS,
    step(dt, budget = Infinity) { advance(dt, budget); render(); },
    step0(dt, budget = 2) { advance(dt, budget); }, // the state only, not drawn (checks)
    render,
    seek,
    // from a standing truck (seek(s, 0)) up to `to` m/s over `over` seconds
    launch: (to = CRUISE, over = 9) => drv.launch(to, over),
    // a given shot now: kind (cameras.js KINDS), side +1 sea / -1 land, then `settle` seconds run
    shot(kind, side = 1, settle = 2, dt = 1 / 30) {
      director.state.auto = false;
      director.next(kind);
      director.state.side = side;
      for (let t = 0; t < settle; t += dt) advance(dt, Infinity);
      render();
      return { kind, side, s: drv.st.s, t: timeline.t };
    },
    auto(on = true) { director.state.auto = on; },
    // the breakout at story time t (stills, checks): everything as it is at that moment
    at(t) {
      timeline.seek(t);
      bo.reset();
      mode = 'breakout';
      section.classList.add('breakout');
      advance(0, Infinity);
      render();
      return { t, mode };
    },
    // frame time: render (plus a one-pixel read so the GPU must finish), n frames, median and 95th percentile in ms
    bench(n = 120, withUpdate = true, dt = 1 / 60) {
      const gl = renderer.getContext(), px = new Uint8Array(4), times = [];
      renderer.info.autoReset = false;
      let calls = 0, tris = 0, worst = 0, worstAt = 0;
      const spikes = [], progs = () => renderer.info.programs.length, pAll = progs();
      prof.on = true;
      for (let i = 0; i < n + 10; i++) {
        renderer.info.reset();
        const p0 = progs(), a = performance.now();
        if (withUpdate) advance(dt, 2);
        render();
        const cpu = performance.now() - a;
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const ms = performance.now() - a;
        if (i >= 10) { times.push(ms); if (ms > worst) { worst = ms; worstAt = timeline.t; } }
        if (i >= 10 && ms > 8) spikes.push({ t: +timeline.t.toFixed(2), ms: +ms.toFixed(1), cpu: +cpu.toFixed(1), newPrograms: progs() - p0, ...prof.last });
        calls = Math.max(calls, renderer.info.render.calls);
        tris = Math.max(tris, renderer.info.render.triangles);
      }
      renderer.info.autoReset = true;
      prof.on = false;
      times.sort((x, y) => x - y);
      return { median: +times[n >> 1].toFixed(2), p95: +times[Math.floor(n * 0.95)].toFixed(2), max: +times.at(-1).toFixed(2), worstAt: +worstAt.toFixed(2), calls, triangles: tris,
        newPrograms: progs() - pAll, spikes: spikes.slice(0, 12) };
    },
  };
  return api;
}
