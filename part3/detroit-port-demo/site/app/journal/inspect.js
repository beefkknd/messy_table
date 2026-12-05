// Inspection findings: a 3D tractor-trailer that unpacks along each part's travel, a see-through mode for the shell,
// an X-ray scan mode (xray.js), and numbered pins that ride with their parts. Model and travels: vehicles/glb/truck-inspection.{glb,json}.
// Blender axes (front +x, left +y, up +z) map to three.js as (x, z, -y).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createXray } from './xray.js';
import { disclaimerHtml } from './disclaimer.js';

const BASE = '../../vehicles/glb/';
const AMBER = new THREE.Color('#e3a72b');
const b2t = ([x, y, z]) => new THREE.Vector3(x, z, -y);
// unpack order: a part starts moving at its delay (fraction of the slider) and eases over SPAN
const DELAY = [[/roof/, 0], [/front_wall/, 0.06], [/wall_/, 0.1], [/door/, 0.14], [/cab_shell/, 0.2], [/hood/, 0.24], [/stacks/, 0.24], [/tank/, 0.3], [/wheel|spare/, 0.36]];
const SPAN = 0.62;
const LABEL_OFF = { 1: [46, -96], 2: [-150, -92], 3: [-58, 86], 4: [46, -128], 5: [40, -150], 6: [-300, 110] };

const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
export function partLabel(name) {
  const [group, ...rest] = name.split('_');
  const p = name.match(/pallet_(\d+)_([lr])/);
  const what = p ? `pallet row ${+p[1]}, ${p[2] === 'l' ? 'left' : 'right'}` : rest.join(' ').replace(/\b(left|right)$/, ', $1').replace(' ,', ',');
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
        <div class="i-bar">
          <button class="i-play j-btn small" type="button" aria-label="Play unpack">▶ Unpack</button>
          <label class="i-slider"><span>Assembled</span><input type="range" min="0" max="1000" value="0" aria-label="Assembled to unpacked"><span>Unpacked</span></label>
          <label class="i-toggle"><input type="checkbox" class="i-ghost" checked> See-through</label>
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
  const slider = $('.i-slider input'), ghostBox = $('.i-ghost'), cardsEl = $('.i-cards');
  const state = { t: 0, ghost: true, open: null, play: null, scan: 0, visible: true };
  view.classList.add('ghost');

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 600);
  // the home view pulls back and rises as the truck unpacks, until the viewer orbits by hand
  const HOME = { pos: new THREE.Vector3(11, 11, 24.5), target: new THREE.Vector3(-6.9, 1.6, 0.6) };
  const OPEN = { pos: new THREE.Vector3(8, 23.5, 27.5), target: new THREE.Vector3(-6.6, 1.2, 1.4) };
  let userMoved = false;
  camera.position.copy(HOME.pos);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.5;
  controls.maxDistance = 90; // the whole truck with room around it
  controls.maxPolarAngle = 1.5;
  controls.addEventListener('start', () => {
    userMoved = true;
    flight = null;
    if (beat) {
      beat = null;
      xray?.release();
    }
  });
  scene.add(new THREE.HemisphereLight('#eef6ff', '#8a94a6', 1.6));
  const sun = new THREE.DirectionalLight('#ffffff', 2.4);
  sun.position.set(6, 18, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 10, bottom: -10, near: 1, far: 50 });
  sun.target.position.set(-7, 0, 0);
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.14 }));
  ground.position.set(-7, 0, 0);
  ground.receiveShadow = true;
  scene.add(ground);

  const glass = new THREE.MeshStandardMaterial({ color: '#cfeefb', emissive: '#8fd9f6', emissiveIntensity: 0.08, transparent: true, opacity: 0.16,
    roughness: 0.15, metalness: 0, depthWrite: false, side: THREE.DoubleSide });
  const edgeMat = new THREE.LineBasicMaterial({ color: '#2ab4e2', transparent: true, opacity: 0.85 });
  const amberGlass = new THREE.MeshStandardMaterial({ color: '#f3c565', emissive: '#e3a72b', emissiveIntensity: 0.55, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  const scanMat = new THREE.MeshBasicMaterial({ color: '#8fd9f6', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 3.2).rotateY(Math.PI / 2), scanMat);
  scan.add(new THREE.LineSegments(new THREE.EdgesGeometry(scan.geometry), new THREE.LineBasicMaterial({ color: '#2ab4e2', transparent: true, opacity: 0.6 })));
  scan.visible = false;
  scene.add(scan);

  let parts = [], pins = [], ready = false, xray = null, xrayWanted = false;
  const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2(), tmp = new THREE.Vector3();

  function amberize(mat) {
    const m = mat.clone();
    m.color.lerp(AMBER, 0.65);
    m.emissive = AMBER.clone();
    m.emissiveIntensity = 0.35;
    return m;
  }

  async function load() {
    const [gltf, info] = await Promise.all([
      new GLTFLoader().loadAsync(BASE + 'truck-inspection.glb'),
      fetch(BASE + 'truck-inspection.json').then((r) => {
        if (!r.ok) throw new Error(`truck-inspection.json: HTTP ${r.status}`);
        return r.json();
      }),
    ]);
    const root = gltf.scene;
    scene.add(root);
    const hot = new Map(findings.map((f) => [f.part, f.id]));
    parts = info.parts.map((p) => {
      const node = root.getObjectByName(p.name);
      if (!node) throw new Error(`part ${p.name} missing from the GLB`);
      const meshes = [];
      node.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        const finding = hot.has(p.name) && p.name !== 'trailer_floor';
        o.userData = { part: p.name, shell: p.shell, solid: finding ? amberize(o.material) : o.material };
        o.material = o.userData.solid;
        if (p.shell) {
          const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 28), edgeMat);
          e.visible = false;
          e.raycast = () => {};
          o.add(e);
          o.userData.edges = e;
          o.userData.ghost = finding ? amberGlass : glass;
        }
        meshes.push(o);
      });
      const delay = (DELAY.find(([re]) => re.test(p.name)) || [null, 0])[1];
      return { ...p, node, meshes, base: node.position.clone(), baseRot: node.rotation.y, move: b2t(p.move_m), delay, label: partLabel(p.name) };
    });
    const byName = new Map(parts.map((p) => [p.name, p]));
    for (const f of info.sample_findings) {
      const part = byName.get(f.part), card = findings.find((x) => x.id === f.id);
      if (!part || !card) continue;
      const anchor = new THREE.Object3D();
      anchor.position.copy(b2t(f.at));
      part.node.attach(anchor);
      if (f.zone) {
        const [sx, sy, sz] = f.zone.size;
        const box = new THREE.Mesh(new THREE.BoxGeometry(sx, sz + 0.06, sy), amberGlass);
        box.position.copy(b2t(f.zone.centre));
        box.add(new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: '#e3a72b' })));
        box.userData = { part: f.part, zoneOf: f.id };
        part.node.attach(box);
      }
      pins.push({ ...card, where: f.where, anchor });
    }
    const solids = new Set(parts.flatMap((p) => p.meshes.map((m) => m.userData.solid)));
    xray = createXray({ scene, root, parts, base: BASE, solidMaterials: solids, onPass: startBeat });
    await xray.ready;
    const next = Math.max(...findings.map((f) => f.id)) + 1;
    xray.found.forEach((f, k) => pins.push({ id: next + k, xray: f, title: f.label, where: f.where, chip: f.label, tool: f.tool,
      detail: 'Seen in the X-ray scan image; outlined for a closer look.', t: 'during the scan', anchor: f.anchor }));
    $('.i-xray').disabled = false;
    renderPins();
    renderCards();
    ready = true;
    $('.i-loading').remove();
    apply();
  }

  function poseParts() {
    for (const p of parts) {
      const u = ease((state.t - p.delay) / SPAN);
      if (p.hinge) p.node.rotation.y = p.baseRot + THREE.MathUtils.degToRad(p.hinge.open_deg) * u;
      else p.node.position.copy(p.base).addScaledVector(p.move, u);
      for (const m of p.meshes) {
        const g = state.ghost && m.userData.shell && !xray?.on;
        m.material = g ? m.userData.ghost : m.userData.solid;
        m.castShadow = !g;
        if (m.userData.edges) m.userData.edges.visible = g;
      }
    }
  }

  function apply() {
    poseParts();
    slider.value = Math.round(state.t * 1000);
    if (!userMoved) homeView();
  }

  function homeView() {
    const k = ease(state.t);
    camera.position.lerpVectors(HOME.pos, OPEN.pos, k);
    controls.target.lerpVectors(HOME.target, OPEN.target, k);
  }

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

  function openCard(id) {
    state.open = state.open === id ? null : id;
    for (const el of section.querySelectorAll('[data-id]')) el.classList.toggle('open', +el.dataset.id === state.open);
    const card = cardsEl.querySelector(`.i-card[data-id="${state.open}"]`);
    card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function placePins() {
    const w = host.clientWidth, h = host.clientHeight;
    for (const p of pins) {
      p.anchor.getWorldPosition(tmp).project(camera);
      const x = (tmp.x + 1) / 2 * w, y = (1 - tmp.y) / 2 * h, hide = tmp.z > 1;
      const [dx, dy] = LABEL_OFF[p.id] || [40, -80];
      const off = hide || (p.xray && !(xray.on && p.xray.passed));
      const quiet = !p.xray && xray?.on; // in the X-ray the earlier findings keep their pins, not their chips
      const pin = pinsEl.querySelector(`.i-pin[data-id="${p.id}"]`), chip = pinsEl.querySelector(`.i-chip[data-id="${p.id}"]`), line = leaders.querySelector(`line[data-id="${p.id}"]`);
      pin.style.transform = `translate(${x}px, ${y}px)`;
      chip.style.transform = `translate(${x + dx}px, ${y + dy}px)`;
      Object.entries({ x1: x, y1: y, x2: x + dx, y2: y + dy }).forEach(([k, v]) => line.setAttribute(k, v.toFixed(1)));
      pin.style.visibility = off ? 'hidden' : '';
      if (p.xray && !off !== !!p.landed) {
        p.landed = !off;
        pin.classList.toggle('x-land', p.landed); // a found shape's marker drops in
      }
      for (const e of [chip, line]) e.style.visibility = off || quiet ? 'hidden' : '';
      p.screen = { x, y, dx, dy, hide: off };
    }
  }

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
    g.font = '500 12px "IBM Plex Sans", sans-serif';
    for (const p of pins) {
      const s = p.screen;
      if (!s || s.hide) continue;
      const cx = s.x + s.dx, cy = s.y + s.dy, label = `${p.id}  ${p.chip || p.where}`, w = g.measureText(label).width + 16;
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
      g.font = '500 12px "IBM Plex Sans", sans-serif';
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

  const clock = new THREE.Clock();
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, clock.getDelta());
    if (!state.visible) return;
    if (state.play) {
      state.t = Math.min(1, Math.max(0, state.t + state.play * dt / 2.6));
      if (state.t === 0 || state.t === 1) {
        state.play = null;
        $('.i-play').textContent = state.t ? '◀ Pack' : '▶ Unpack';
      }
      apply();
    }
    if (xrayWanted && state.t === 0) {
      xrayWanted = false;
      xray.start();
      apply();
    }
    if (xray) {
      const was = xray.sweeping;
      xray.tick(dt);
      if (xray.on) showXrayFinds(was && !xray.sweeping);
    }
    tickCamera(dt);
    scan.visible = ready && state.ghost && state.t < 0.08 && !xray?.on;
    if (scan.visible) {
      state.scan = (state.scan + dt / 4.2) % 1;
      scan.position.set(-17.6 + 16 * ease(state.scan), 2.7, 0);
      scanMat.opacity = 0.22 * Math.sin(Math.PI * state.scan);
    }
    controls.update();
    renderer.render(scene, camera);
    if (ready) placePins();
  }
  frame();
  new IntersectionObserver(([e]) => (state.visible = e.isIntersecting)).observe(view);

  slider.addEventListener('input', () => {
    state.play = null;
    state.t = slider.value / 1000;
    apply();
  });
  $('.i-play').onclick = () => {
    state.play = state.t >= 0.999 ? -1 : 1;
    $('.i-play').textContent = state.play > 0 ? '▶ Unpack' : '◀ Pack';
  };
  // X-ray: pack first if unpacked, then sweep; the finds appear (pin, chip, card) as the gate passes them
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
  function setXray(on) {
    view.classList.toggle('xray', on);
    $('.i-xray').textContent = on ? 'Exit X-ray' : 'X-ray scan';
    $('.i-xray').setAttribute('aria-pressed', String(on));
    for (const el of [slider, ghostBox, $('.i-play')]) el.disabled = on;
    xstat.hidden = !on;
    $('.i-replay').hidden = true;
    if (on) {
      if (!section.classList.contains('full')) full(true);
      xstat.textContent = 'X-ray scan (sample) · starting…';
      state.play = state.t > 0 ? -1 : null;
      xrayWanted = true;
      return;
    }
    xrayWanted = false;
    xray.stop();
    for (const c of cardsEl.querySelectorAll('.i-card.x')) c.hidden = true;
    countFindings();
    flight = beat = null;
    apply();
  }
  $('.i-xray').onclick = () => setXray(!xray.on && !xrayWanted);
  $('.i-replay').onclick = () => {
    $('.i-replay').hidden = true;
    xray.start();
  };
  ghostBox.onchange = () => {
    state.ghost = ghostBox.checked;
    view.classList.toggle('ghost', state.ghost);
    apply();
  };
  $('.i-reset').onclick = () => {
    flight = beat = null;
    userMoved = false;
    homeView();
  };
  // Full window: the truck edge to edge, controls floating, findings in a drawer folded to its numbers.
  const full = (on) => {
    section.classList.toggle('full', on);
    if (!on) section.classList.remove('drawer');
    document.documentElement.classList.toggle('i-locked', on);
    $('.i-full').textContent = on ? 'Close' : 'Full window';
    if (!on && document.fullscreenElement) document.exitFullscreen?.();
    requestAnimationFrame(resize);
  };
  $('.i-full').onclick = () => full(!section.classList.contains('full'));
  // the browser's own full screen where allowed, the full window otherwise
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
      if (state.open !== id) openCard(id);
      return flyTo(closePose(find));
    }
    openCard(id);
  });

  function pick(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(parts.flatMap((p) => p.meshes), false);
    // in see-through mode the glass shell lets the pointer reach what is inside
    const hit = (state.ghost && hits.find((h) => !h.object.userData.shell)) || hits[0];
    return hit ? hit.object.userData.part : null;
  }
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!ready || e.buttons) return;
    const name = pick(e);
    tip.hidden = !name;
    if (name) {
      const r = view.getBoundingClientRect(), f = findings.find((x) => x.part === name);
      tip.textContent = `${partLabel(name)}${f ? ` · finding ${f.id}` : ''}`;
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

  const api = {
    ready: load().catch((err) => {
      console.error(err);
      $('.i-loading').textContent = `The 3D model could not load: ${err.message}`;
    }),
    set(t, ghost) {
      state.play = null;
      state.t = t;
      if (ghost != null) {
        state.ghost = ghostBox.checked = ghost;
        view.classList.toggle('ghost', ghost);
      }
      apply();
    },
    open: (id) => openCard(id),
    snapshot,
    full,
    get state() {
      return { t: state.t, ghost: state.ghost, open: state.open, parts: parts.length, pins: pins.length };
    },
  };
  return api;
}
