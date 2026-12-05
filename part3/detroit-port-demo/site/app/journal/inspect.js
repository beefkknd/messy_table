// Inspection findings: a 3D tractor-trailer that unpacks along each part's travel, a see-through mode for the shell,
// and numbered pins that ride with their parts. Model and travels: vehicles/glb/truck-inspection.{glb,json}.
// Blender axes (front +x, left +y, up +z) map to three.js as (x, z, -y).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const BASE = '../../vehicles/glb/';
const AMBER = new THREE.Color('#e3a72b');
const b2t = ([x, y, z]) => new THREE.Vector3(x, z, -y);
// unpack order: a part starts moving at its delay (fraction of the slider) and eases over SPAN
const DELAY = [[/roof/, 0], [/front_wall/, 0.06], [/wall_/, 0.1], [/door/, 0.14], [/cab_shell/, 0.2], [/hood/, 0.24], [/stacks/, 0.24], [/tank/, 0.3], [/wheel|spare/, 0.36]];
const SPAN = 0.62;
const LABEL_OFF = { 1: [46, -96], 2: [-150, -92], 3: [-58, 86], 4: [46, -128] };

const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
export function partLabel(name) {
  const [group, ...rest] = name.split('_');
  const p = name.match(/pallet_(\d+)_([lr])/);
  const what = p ? `pallet row ${+p[1]}, ${p[2] === 'l' ? 'left' : 'right'}` : rest.join(' ').replace(/\b(left|right)$/, ', $1').replace(' ,', ',');
  return `${group === 'tractor' ? 'Tractor' : 'Trailer'} · ${what}`;
}

export function createInspection(section, { findings, recordedBy, toolNote, findingRow, onRow }) {
  section.innerHTML = `
    <h2 id="h-inspection">Inspection findings <small>${findings.length} findings · entered by operator · places are examples</small></h2>
    <div class="i-wrap">
      <div class="i-view">
        <div class="i-canvas"></div>
        <svg class="i-leaders" aria-hidden="true"></svg>
        <div class="i-pins"></div>
        <div class="i-tip" hidden></div>
        <p class="i-note">Generic tractor-trailer model: its box body stands in for this truck's 40 ft container. Not this vehicle's scan.</p>
        <div class="i-bar">
          <button class="i-play j-btn small" type="button" aria-label="Play unpack">▶ Unpack</button>
          <label class="i-slider"><span>Assembled</span><input type="range" min="0" max="1000" value="0" aria-label="Assembled to unpacked"><span>Unpacked</span></label>
          <label class="i-toggle"><input type="checkbox" class="i-ghost" checked> See-through</label>
          <button class="i-reset j-btn small" type="button">Reset view</button>
          <button class="i-full j-btn small" type="button">Full window</button>
          ${new URLSearchParams(location.search).get('from') === 'site' ? '<a class="i-site j-btn small" href="index.html?panels=journal">Back to site</a>' : ''}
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
  const camera = new THREE.PerspectiveCamera(30, 1, 0.3, 400);
  // the home view pulls back and rises as the truck unpacks, until the viewer orbits by hand
  const HOME = { pos: new THREE.Vector3(11, 11, 24.5), target: new THREE.Vector3(-6.9, 1.6, 0.6) };
  const OPEN = { pos: new THREE.Vector3(8, 23.5, 27.5), target: new THREE.Vector3(-6.6, 1.2, 1.4) };
  let userMoved = false;
  camera.position.copy(HOME.pos);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 6;
  controls.maxDistance = 60;
  controls.maxPolarAngle = 1.5;
  controls.addEventListener('start', () => (userMoved = true));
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

  let parts = [], pins = [], ready = false;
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
    renderPins();
    renderCards();
    ready = true;
    $('.i-loading').remove();
    apply();
  }

  function apply() {
    for (const p of parts) {
      const u = ease((state.t - p.delay) / SPAN);
      if (p.hinge) p.node.rotation.y = p.baseRot + THREE.MathUtils.degToRad(p.hinge.open_deg) * u;
      else p.node.position.copy(p.base).addScaledVector(p.move, u);
      for (const m of p.meshes) {
        const g = state.ghost && m.userData.shell;
        m.material = g ? m.userData.ghost : m.userData.solid;
        m.castShadow = !g;
        if (m.userData.edges) m.userData.edges.visible = g;
      }
    }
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
      <button class="i-chip" data-id="${p.id}" type="button"><b>${p.id}</b>${p.where}</button>`).join('');
    leaders.innerHTML = pins.map((p) => `<line data-id="${p.id}"></line>`).join('');
  }

  function renderCards() {
    cardsEl.innerHTML = `<p class="i-cardshead">Recorded at secondary bay A <span class="j-src j-src-opr" title="Entered by operator">OPR</span></p>` + pins.map((p) => {
      const row = findingRow(p.id);
      return `<article class="i-card" data-id="${p.id}" tabindex="0">
        <header><span class="i-num">${p.id}</span><b>${p.title}</b><span class="j-review">Needs review</span></header>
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
      const pin = pinsEl.querySelector(`.i-pin[data-id="${p.id}"]`), chip = pinsEl.querySelector(`.i-chip[data-id="${p.id}"]`), line = leaders.querySelector(`line[data-id="${p.id}"]`);
      pin.style.transform = `translate(${x}px, ${y}px)`;
      chip.style.transform = `translate(${x + dx}px, ${y + dy}px)`;
      Object.entries({ x1: x, y1: y, x2: x + dx, y2: y + dy }).forEach(([k, v]) => line.setAttribute(k, v.toFixed(1)));
      for (const e of [pin, chip, line]) e.style.visibility = hide ? 'hidden' : '';
      p.screen = { x, y, dx, dy, hide };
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
      const cx = s.x + s.dx, cy = s.y + s.dy, label = `${p.id}  ${p.where}`, w = g.measureText(label).width + 16;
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
    scan.visible = ready && state.ghost && state.t < 0.08;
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
  ghostBox.onchange = () => {
    state.ghost = ghostBox.checked;
    view.classList.toggle('ghost', state.ghost);
    apply();
  };
  $('.i-reset').onclick = () => {
    userMoved = false;
    homeView();
  };
  const full = (on) => {
    section.classList.toggle('full', on);
    document.documentElement.classList.toggle('i-locked', on);
    $('.i-full').textContent = on ? 'Close full window' : 'Full window';
    requestAnimationFrame(resize);
  };
  $('.i-full').onclick = () => full(!section.classList.contains('full'));
  window.addEventListener('keydown', (e) => e.key === 'Escape' && section.classList.contains('full') && full(false));
  section.addEventListener('click', (e) => {
    const row = e.target.closest('[data-row]');
    if (row) {
      e.preventDefault();
      full(false);
      onRow(+row.dataset.row);
      return;
    }
    const pin = e.target.closest('.i-pin, .i-chip, .i-card');
    if (pin) openCard(+pin.dataset.id);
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
