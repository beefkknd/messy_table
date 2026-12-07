// Inspection findings: the tractor-trailer of vehicles/glb/truck-inspection-2 unpacked step by step (doors, load bar,
// each row of cargo out onto the ground, then the cab checks), a see-through shell, the shell lifted open, numbered
// pins that ride with their parts, and the X-ray scan: a glowing wave burns the truck into a scanner picture and finds
// the hidden sample shapes (xray.js). Every pose comes from the step data at time T (inspect-data.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadTruck, poseAt, stepAt, b2t, ease, BASE } from './inspect-data.js';
import { createXray } from './xray.js';
import { dressTruck, ghostMaterial } from './inspect-look.js';
import { disclaimerHtml } from './disclaimer.js';
import { followGoal, HOME } from './inspect-camera.js';

const AMBER = new THREE.Color('#e3a72b');
const PLAY_SPEED = 3; // sequence seconds per second when playing
const SEEK_SPEED = 9; // when stepping, packing for the scan, or jumping from the step list
const LABEL_OFF = { 1: [46, -96], 2: [-150, -92], 3: [-58, 86], 4: [46, -128], 5: [40, -150], 6: [-300, 110] };

export function partLabel(name, node) {
  if (node?.group === 'cargo') return `Cargo · row ${node.row}${node.side && node.side !== 'both' && node.side !== 'middle' ? `, ${node.side === 'l' ? 'left' : 'right'}` : ''} · ${node.load}`;
  const [group, ...rest] = name.split('_');
  const what = rest.join(' ').replace(/ (\d) ([lr])$/, (m, n, s) => ` ${n}, ${s === 'l' ? 'left' : 'right'}`).replace(/\b(left|right)$/, ', $1').replace(' ,', ',');
  return `${group === 'tractor' ? 'Tractor' : 'Trailer'} · ${what}`;
}

export function createInspection(section, { findings, recordedBy, toolNote, findingRow, onRow }) {
  section.innerHTML = `
    <h2 id="h-inspection">Inspection findings <small><span class="i-count">${findings.length} findings</span> · entered by operator · places are examples</small></h2>
    <div class="i-wrap">
      <div class="i-view">
        <div class="i-canvas"></div>
        <svg class="i-leaders" aria-hidden="true"></svg>
        <div class="i-pins"></div>
        <div class="i-tip" hidden></div>
        <p class="i-note">Generic tractor with a box trailer, like this truck. Not this vehicle's scan.</p>
        <p class="i-xstat" hidden></p>
        <ol class="i-steps" hidden></ol>
        <div class="i-bar">
          <button class="i-play j-btn small" type="button" aria-label="Play the unpack">▶ Unpack</button>
          <button class="i-prev j-btn small" type="button" title="Previous step" aria-label="Previous step">◀</button>
          <button class="i-next j-btn small" type="button" title="Next step" aria-label="Next step">▶|</button>
          <label class="i-slider"><input class="i-scrub" type="range" min="0" max="1000" value="0" aria-label="Unpack sequence"></label>
          <button class="i-step j-btn small" type="button" aria-expanded="false" title="All steps">Closed</button>
          <label class="i-toggle"><input type="checkbox" class="i-ghost" checked> See-through</label>
          <label class="i-toggle"><input type="checkbox" class="i-open"> Lift shell</label>
          <button class="i-xray j-btn small" type="button" aria-pressed="false" disabled>X-ray scan</button>
          <button class="i-replay j-btn small" type="button" hidden>↻ Replay scan</button>
          <button class="i-reset j-btn small" type="button">Reset view</button>
          <button class="i-full j-btn small" type="button">Full window</button>
          <button class="i-fs j-btn small" type="button" title="Use the whole screen (Esc leaves)">Full screen</button>
          <a class="i-site j-btn small" href="index.html?panels=journal">Back to site</a>
          ${disclaimerHtml('in-bar')}
        </div>
        <p class="i-loading">Loading the 3D model…</p>
      </div>
      <aside class="i-cards" aria-label="Findings"></aside>
    </div>
    <p class="j-legend">${toolNote}</p>`;
  const $ = (s) => section.querySelector(s);
  const view = $('.i-view'), host = $('.i-canvas'), pinsEl = $('.i-pins'), leaders = $('.i-leaders'), tip = $('.i-tip');
  const scrub = $('.i-scrub'), ghostBox = $('.i-ghost'), openBox = $('.i-open'), cardsEl = $('.i-cards'), stepsEl = $('.i-steps');
  // T: sequence time (s); seek: where T is heading and how fast; open: shell lift 0..1
  const state = { T: 0, seek: null, ghost: true, open: 0, openGoal: 0, sel: null, visible: true, scanned: false, scanWanted: false };
  view.classList.add('ghost');

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // with a blur radius: softer than PCFSoft at this map size
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 800);
  camera.position.copy(HOME.pos);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.5;
  controls.maxDistance = 140;
  controls.maxPolarAngle = 1.5;
  let userMoved = false;
  controls.addEventListener('start', () => {
    userMoved = true; // his own view stays until Reset view
    flight = null;
    if (beat) {
      beat = null;
      xray?.release();
    }
  });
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

  const glass = ghostMaterial('#a9d6ec', '#2ab4e2'), amberGlass = ghostMaterial('#f3c565', '#e3a72b');

  let truck = null, xray = null, look = null, pins = [], ready = false;
  const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2(), tmp = new THREE.Vector3();

  function amberize(mat) {
    const m = mat.clone();
    m.color.lerp(AMBER, 0.65);
    m.emissive = AMBER.clone();
    m.emissiveIntensity = 0.35;
    return m;
  }

  async function load() {
    truck = await loadTruck();
    scene.add(truck.root);
    poseAt(truck, 0);
    look = dressTruck({ scene, renderer, truck, lights: { hemi, sun } });
    const hot = new Set(findings.map((f) => f.part));
        for (const n of truck.nodes.values()) {
      for (const o of n.meshes) {
        o.castShadow = o.receiveShadow = true;
        const finding = hot.has(n.name) && n.name !== 'trailer_floor';
        o.userData = { part: n.name, shell: n.shell, solid: finding ? amberize(o.material) : o.material };
        o.material = o.userData.solid;
        if (n.shell) o.userData.ghost = finding ? amberGlass : glass; // glass, not a wire cage: no edge lines
      }
    }
    for (const f of truck.info.sample_findings) {
      const node = truck.nodes.get(f.part)?.node, card = findings.find((x) => x.id === f.id);
      if (!node || !card) continue;
      const anchor = new THREE.Object3D();
      anchor.position.copy(b2t(f.at));
      node.attach(anchor);
      if (f.zone) {
        const [sx, sy, sz] = f.zone.size;
        const box = new THREE.Mesh(new THREE.BoxGeometry(sx, sz + 0.06, sy), amberGlass);
        box.position.copy(b2t(f.zone.centre));
        box.add(new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: '#e3a72b' })));
        box.raycast = () => {};
        node.attach(box);
      }
      pins.push({ ...card, where: f.where, anchor });
    }
    const solids = new Set([...truck.nodes.values()].flatMap((n) => n.meshes.map((m) => m.userData.solid)));
    const bounds = new THREE.Box3().setFromObject(truck.root);
    xray = createXray({ scene, root: truck.root, parts: [...truck.nodes.values()], base: BASE, solidMaterials: solids, onPass: startBeat,
      ends: [bounds.max.x + 0.6, bounds.min.x - 0.5] });
    await xray.ready;
    const next = Math.max(...findings.map((f) => f.id)) + 1;
    xray.found.forEach((f, k) => pins.push({ id: next + k, xray: f, title: f.label, where: f.where, chip: f.label, tool: f.tool,
      detail: 'Seen in the X-ray scan image; outlined for a closer look.', t: 'during the scan', anchor: f.anchor }));
    renderSteps();
    renderPins();
    renderCards();
    $('.i-xray').disabled = false;
    ready = true;
    $('.i-loading').remove();
    apply();
  }

  // ---- pose, controls, labels ----
  function apply() {
    poseAt(truck, state.T, state.open);
    for (const n of truck.nodes.values()) {
      for (const m of n.meshes) {
        const g = state.ghost && m.userData.shell && !xray.on;
        m.material = g ? m.userData.ghost : m.userData.solid;
        m.castShadow = !g && !xray.on;
      }
    }
    if (!state.dragging) scrub.value = Math.round((state.T / truck.total) * 1000);
    const k = stepAt(truck, state.T), s = truck.steps[k - 1];
    $('.i-step').textContent = k ? `${k} of ${truck.steps.length} · ${s.short}` : 'Closed';
    $('.i-step').title = s ? s.label : 'All steps';
    $('.i-play').textContent = state.seek?.play ? '❚❚ Pause' : state.T >= truck.total - 1e-3 ? '↺ Again' : '▶ Unpack';
    for (const li of stepsEl.children) li.classList.toggle('on', +li.dataset.k === k);
  }

  function renderSteps() {
    stepsEl.innerHTML = truck.steps.map((s) => `<li data-k="${s.id}" title="${s.label}"><b>${s.id}</b>${s.short}</li>`).join('');
  }

  function seek(to, speed = SEEK_SPEED, play = false) {
    state.seek = { to: Math.max(0, Math.min(truck.total, to)), speed, play };
  }

  // ---- findings: pins, chips, cards ----
  function renderPins() {
    pinsEl.innerHTML = pins.map((p) => `<button class="i-pin" data-id="${p.id}" type="button" aria-label="Finding ${p.id}">${p.id}</button>
      <button class="i-chip${p.xray ? ' x' : ''}" data-id="${p.id}" type="button"><b>${p.id}</b>${p.chip || p.where}</button>`).join('');
    leaders.innerHTML = pins.map((p) => `<line data-id="${p.id}"></line>`).join('');
  }

  function renderCards() {
    cardsEl.innerHTML = `<p class="i-cardshead"><button class="i-drawer" type="button" aria-label="Show or hide the findings">‹</button><span>Recorded at secondary bay A</span> <span class="j-src j-src-opr" title="Entered by operator">OPR</span></p>` + pins.map((p) => {
      const row = findingRow(p.id);
      return `<article class="i-card${p.xray ? ' x' : ''}" data-id="${p.id}" tabindex="0"${p.xray ? ' hidden' : ''}>
        <header><span class="i-num">${p.id}</span><b>${p.title}</b><span class="j-review">Needs review</span></header>
        ${p.xray ? '<figure class="i-inset" hidden><canvas width="480" height="270" aria-label="Close view of the shape in the X-ray scan"></canvas><figcaption>X-ray scan (sample), close view</figcaption></figure>' : ''}
        <dl>
          <div><dt>Location</dt><dd>${p.where}</dd></div>
          <div class="i-more"><dt>Finding</dt><dd>${p.detail}</dd></div>
          <div><dt>Tool</dt><dd>${p.tool}</dd></div>
          <div class="i-more"><dt>Time</dt><dd class="mono">${p.t}</dd></div>
          <div class="i-more"><dt>Recorded by</dt><dd>${recordedBy}</dd></div>
          <div class="i-more"><dt>Journal</dt><dd><a class="j-link" href="#timeline" data-row="${row.i}">Row ${row.n} · ${row.t} ${row.event}</a></dd></div>
        </dl>
      </article>`;
    }).join('');
  }

  function openCard(id) {
    state.sel = state.sel === id ? null : id;
    for (const el of section.querySelectorAll('[data-id]')) el.classList.toggle('open', +el.dataset.id === state.sel);
    cardsEl.querySelector(`.i-card[data-id="${state.sel}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function placePins() {
    const w = host.clientWidth, h = host.clientHeight;
    for (const p of pins) {
      p.anchor.getWorldPosition(tmp).project(camera);
      const x = (tmp.x + 1) / 2 * w, y = (1 - tmp.y) / 2 * h;
      const [dx, dy] = LABEL_OFF[p.id] || [40, -80];
      const off = tmp.z > 1 || (p.xray && !(xray.on && p.xray.passed));
      const quiet = !p.xray && xray.on; // in the X-ray the earlier findings keep their pins, not their chips
      const pin = pinsEl.querySelector(`.i-pin[data-id="${p.id}"]`), chip = pinsEl.querySelector(`.i-chip[data-id="${p.id}"]`), line = leaders.querySelector(`line[data-id="${p.id}"]`);
      pin.style.transform = `translate(${x}px, ${y}px)`;
      chip.style.transform = `translate(${x + dx}px, ${y + dy}px)`;
      Object.entries({ x1: x, y1: y, x2: x + dx, y2: y + dy }).forEach(([k, v]) => line.setAttribute(k, v.toFixed(1)));
      pin.style.visibility = off ? 'hidden' : '';
      if (p.xray && !off !== !!p.landed) {
        p.landed = !off;
        pin.classList.toggle('x-land', p.landed);
      }
      for (const e of [chip, line]) e.style.visibility = off || quiet ? 'hidden' : '';
      p.screen = { x, y, dx, dy, hide: off };
    }
  }

  // ---- the scan: pack first, then sweep; the finds appear (pin, chip, card) as the wave passes them ----
  const xstat = $('.i-xstat');
  function showXrayFinds(done) {
    let n = 0;
    for (const p of pins) {
      if (!p.xray) continue;
      cardsEl.querySelector(`.i-card[data-id="${p.id}"]`).hidden = !p.xray.passed;
      n += p.xray.passed;
    }
    xstat.textContent = xray.sweeping ? `X-ray scan (sample) · scanning… ${n ? `${n} shape${n > 1 ? 's' : ''} need review` : ''}`
      : `X-ray scan (sample) · complete · ${n ? `${n} shape${n > 1 ? 's' : ''} need review` : 'no shapes marked'}`;
    if (done) $('.i-replay').hidden = false;
    countFindings();
  }
  function countFindings() {
    const n = cardsEl.querySelectorAll('.i-card:not([hidden])').length;
    $('.i-count').textContent = `${n} finding${n === 1 ? '' : 's'}`;
  }
  function setScan(on) {
    view.classList.toggle('xray', on);
    $('.i-xray').textContent = on ? 'Exit X-ray' : 'X-ray scan';
    $('.i-xray').setAttribute('aria-pressed', String(on));
    for (const el of [scrub, ghostBox, openBox, $('.i-play'), $('.i-prev'), $('.i-next'), $('.i-step')]) el.disabled = on;
    stepsEl.hidden = true;
    xstat.hidden = !on;
    $('.i-replay').hidden = true;
    if (on) {
      if (!section.classList.contains('full')) full(true);
      xstat.textContent = 'X-ray scan (sample) · starting…';
      state.scanWanted = true;
      state.openGoal = 0;
      openBox.checked = false;
      seek(0, Math.max(SEEK_SPEED, state.T / 2.5)); // the scan is of the loaded, closed truck: pack it back in about 2.5 s
      return;
    }
    state.scanWanted = false;
    xray.stop();
    for (const c of cardsEl.querySelectorAll('.i-card.x')) c.hidden = true;
    countFindings();
    flight = beat = null;
    apply();
  }

  // Camera moves for the X-ray beats: ease in to frame a found shape side-on, hold, ease back out to the truck.
  let flight = null, beat = null;
  function flyTo({ pos, target }, dur = 1.0, done) {
    userMoved = true;
    flight = { p0: camera.position.clone(), t0: controls.target.clone(), pos, target, u: 0, dur, done };
  }
  function closePose(f) {
    const d = Math.max(f.size.x, f.size.y) * 2.4 + 1.2, side = f.centre.z >= 0 ? 1 : -1;
    return { pos: f.centre.clone().add(new THREE.Vector3(0, d * 0.35, side * d)), target: f.centre.clone() };
  }
  function startBeat(f) {
    if (flight || beat) return;
    beat = { f, t: 0, shot: false, back: false, home: { pos: camera.position.clone(), target: controls.target.clone() } };
    xray.hold(3.8);
    flyTo(closePose(f), 1.1);
  }
  function tickCamera(dt) {
    if (flight) {
      flight.u = Math.min(1, flight.u + dt / flight.dur);
      const k = ease(flight.u);
      camera.position.lerpVectors(flight.p0, flight.pos, k);
      controls.target.lerpVectors(flight.t0, flight.target, k);
      if (flight.u === 1) {
        const done = flight.done;
        flight = null;
        done?.();
      }
    }
    if (!beat) return;
    beat.t += dt;
    if (!beat.shot && beat.t > 1.4) {
      beat.shot = true;
      inset(beat.f);
    }
    if (!beat.back && beat.t > 2.7) {
      beat.back = true;
      flyTo(beat.home, 1.1, () => (beat = null));
    }
  }
  // the framed view, kept as a small picture in the finding's card
  function inset(f) {
    const p = pins.find((x) => x.xray === f), img = cardsEl.querySelector(`.i-card[data-id="${p?.id}"] .i-inset`);
    if (!img) return;
    renderer.render(scene, camera);
    const src = renderer.domElement, w = src.width * 0.56, h = w * 9 / 16;
    const g = img.querySelector('canvas').getContext('2d');
    g.fillStyle = '#0a1424';
    g.fillRect(0, 0, 480, 270);
    g.drawImage(src, (src.width - w) / 2, (src.height - h) / 2, w, h, 0, 0, 480, 270);
    img.hidden = false;
  }

  // ---- frame ----
  const clock = new THREE.Clock();
  const goal = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, clock.getDelta());
    if (!state.visible) return;
    if (!ready) return renderer.render(scene, camera);
    let moved = false;
    if (state.seek) {
      const { to, speed } = state.seek, d = to - state.T;
      state.T = Math.abs(d) <= speed * dt ? to : state.T + Math.sign(d) * speed * dt;
      if (state.T === to) state.seek = null;
      moved = true;
    }
    if (state.open !== state.openGoal) {
      state.open = state.openGoal > state.open ? Math.min(state.openGoal, state.open + dt / 0.9) : Math.max(state.openGoal, state.open - dt / 0.9);
      moved = true;
    }
    if (moved) apply();
    if (state.scanWanted && state.T === 0 && state.open === 0) {
      state.scanWanted = false;
      xray.start();
      apply();
    }
    if (xray.on || xray.sweeping) {
      const was = xray.sweeping;
      xray.tick(dt);
      if (xray.on) showXrayFinds(was && !xray.sweeping);
    } else xray.tick(dt);
    tickCamera(dt);
    look.tick(dt, state, xray.on);
    if (!userMoved) {
      followGoal(truck, state, xray.on, goal);
      const k = 1 - Math.exp(-dt * 1.6);
      camera.position.lerp(goal.pos, k);
      controls.target.lerp(goal.target, k);
    }
    controls.update();
    renderer.render(scene, camera);
    placePins();
  }
  frame();
  new IntersectionObserver(([e]) => (state.visible = e.isIntersecting)).observe(view);

  // ---- controls ----
  scrub.addEventListener('pointerdown', () => (state.dragging = true));
  scrub.addEventListener('pointerup', () => (state.dragging = false));
  scrub.addEventListener('input', () => {
    state.seek = null;
    state.T = (scrub.value / 1000) * truck.total;
    apply();
  });
  $('.i-play').onclick = () => {
    if (state.seek?.play) state.seek = null;
    else {
      if (state.T >= truck.total - 1e-3) state.T = 0;
      seek(truck.total, PLAY_SPEED, true);
    }
    apply();
  };
  $('.i-next').onclick = () => {
    const s = truck.steps.find((x) => x.end > state.T + 1e-3);
    if (s) seek(s.end, PLAY_SPEED * 1.5);
  };
  $('.i-prev').onclick = () => {
    const b = [0, ...truck.steps.map((x) => x.end)].filter((t) => t < state.T - 1e-3).pop();
    if (b != null) seek(b);
  };
  $('.i-step').onclick = () => {
    stepsEl.hidden = !stepsEl.hidden;
    $('.i-step').setAttribute('aria-expanded', String(!stepsEl.hidden));
  };
  stepsEl.addEventListener('click', (e) => {
    const li = e.target.closest('[data-k]');
    if (!li) return;
    const s = truck.steps[+li.dataset.k - 1];
    state.T = s.start; // run the chosen step in front of him
    seek(s.end, PLAY_SPEED * 1.5);
    stepsEl.hidden = true;
    $('.i-step').setAttribute('aria-expanded', 'false');
    apply();
  });
  $('.i-xray').onclick = () => { $('.i-xray').classList.add('tried'); setScan(!xray.on && !state.scanWanted); };
  $('.i-replay').onclick = () => {
    $('.i-replay').hidden = true;
    xray.start();
  };
  ghostBox.onchange = () => {
    state.ghost = ghostBox.checked;
    view.classList.toggle('ghost', state.ghost);
    apply();
  };
  openBox.onchange = () => (state.openGoal = openBox.checked ? 1 : 0);
  $('.i-reset').onclick = () => {
    flight = beat = null;
    userMoved = false;
  };
  const full = (on) => {
    section.classList.toggle('full', on);
    if (!on) section.classList.remove('drawer');
    document.documentElement.classList.toggle('i-locked', on);
    $('.i-full').textContent = on ? 'Close' : 'Full window';
    if (!on && document.fullscreenElement) document.exitFullscreen?.();
    requestAnimationFrame(resize);
  };
  $('.i-full').onclick = () => full(!section.classList.contains('full'));
  $('.i-fs').onclick = () => {
    if (document.fullscreenElement) return document.exitFullscreen?.();
    full(true);
    section.requestFullscreen?.().catch(() => {});
  };
  document.addEventListener('fullscreenchange', () => {
    $('.i-fs').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen';
    requestAnimationFrame(resize);
  });
  window.addEventListener('keydown', (e) => e.key === 'Escape' && section.classList.contains('full') && full(false));
  section.addEventListener('click', (e) => {
    const row = e.target.closest('[data-row]');
    if (row) {
      e.preventDefault();
      full(false);
      onRow(+row.dataset.row);
      return;
    }
    if (e.target.closest('.i-drawer')) return section.classList.toggle('drawer');
    const pin = e.target.closest('.i-pin, .i-chip, .i-card');
    if (!pin) return;
    if (section.classList.contains('full')) section.classList.add('drawer');
    const id = +pin.dataset.id, find = pins.find((p) => p.id === id)?.xray;
    if (find && xray.on && find.passed) {
      if (state.sel !== id) openCard(id);
      return flyTo(closePose(find));
    }
    openCard(id);
  });

  function pick(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects([...truck.nodes.values()].flatMap((n) => n.meshes), false);
    const hit = (state.ghost && hits.find((h) => !h.object.userData.shell)) || hits[0];
    return hit ? hit.object.userData.part : null;
  }
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!ready || e.buttons) return;
    const name = pick(e);
    tip.hidden = !name;
    if (name) {
      const r = view.getBoundingClientRect(), f = findings.find((x) => x.part === name);
      tip.textContent = `${partLabel(name, truck.nodes.get(name))}${f ? ` · finding ${f.id}` : ''}`;
      tip.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 12}px)`;
    }
  });
  renderer.domElement.addEventListener('pointerleave', () => (tip.hidden = true));
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const f = findings.find((x) => x.part === pick(e));
    if (f) openCard(f.id);
  });

  // Print cannot reposition DOM pins on a resized canvas, so print a flat picture with the pins drawn in.
  function snapshot() {
    if (!ready) return;
    renderer.render(scene, camera);
    const src = renderer.domElement, k = src.width / host.clientWidth;
    const cv = Object.assign(document.createElement('canvas'), { width: src.width, height: src.height });
    const g = cv.getContext('2d');
    g.fillStyle = '#eef2f6';
    g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(src, 0, 0);
    g.scale(k, k);
    for (const p of pins) {
      const s = p.screen;
      if (!s || s.hide) continue;
      const cx = s.x + s.dx, cy = s.y + s.dy, label = `${p.id}  ${p.chip || p.where}`;
      g.font = '500 12px "IBM Plex Sans", sans-serif';
      const w = g.measureText(label).width + 16;
      g.strokeStyle = '#e3a72b';
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(s.x, s.y);
      g.lineTo(cx, cy);
      g.stroke();
      g.fillStyle = '#fbfcfd';
      g.fillRect(cx - 6, cy - 12, w, 24);
      g.strokeRect(cx - 6, cy - 12, w, 24);
      g.fillStyle = '#121c33';
      g.fillText(label, cx + 2, cy + 4);
      g.beginPath();
      g.arc(s.x, s.y, 12, 0, Math.PI * 2);
      g.fillStyle = '#e3a72b';
      g.fill();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = '#1d1404';
      g.font = '600 12px "IBM Plex Mono", monospace';
      g.fillText(String(p.id), s.x - 4, s.y + 4);
    }
    let img = section.querySelector('.i-print');
    if (!img) {
      img = Object.assign(document.createElement('img'), { className: 'i-print', alt: 'Inspection model with numbered findings' });
      view.append(img);
    }
    img.src = cv.toDataURL('image/jpeg', 0.92);
  }
  window.addEventListener('beforeprint', snapshot);

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    leaders.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  new ResizeObserver(resize).observe(host);
  resize();

  return {
    ready: load().catch((err) => {
      console.error(err);
      $('.i-loading').textContent = `The 3D model could not load: ${err.message}`;
    }),
    // jump to sequence time T (seconds; a fraction 0..1 is read as a share of the whole), optionally setting see-through
    set(T, ghost) {
      state.seek = null;
      state.T = T <= 1 && T > 0 ? T * truck.total : T;
      if (ghost != null) {
        state.ghost = ghostBox.checked = ghost;
        view.classList.toggle('ghost', ghost);
      }
      apply();
    },
    open: (id) => openCard(id),
    // a fixed camera, as if he had moved it (stills and checks); Reset view hands it back to the follow
    look(pos, target) {
      userMoved = true;
      camera.position.set(...pos);
      controls.target.set(...target);
    },
    scan: (on = true) => setScan(on),
    snapshot,
    full,
    get state() {
      return { T: state.T, total: truck?.total, step: truck ? stepAt(truck, state.T) : 0, ghost: state.ghost, open: state.sel, scan: xray?.on, sweeping: xray?.sweeping, pins: pins.length, userMoved };
    },
  };
}
