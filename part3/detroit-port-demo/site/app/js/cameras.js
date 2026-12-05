// The journal's pole cameras on the site: a slim pole and camera head in the scene (positions estimated, as in the
// journal stills), a quiet plate standing over each head (a board, boards.js; flat on the map), and a compact player
// for sample footage.
// Shown with the mock truck, or on their own from the menu (layout item `cams`).
import * as THREE from 'three';
import { cameras as CAMS } from '../journal/sample-journal.js';
import { footageReady, clips, clipUrl } from '../journal/footage.js';
import { boardFrame, placeLabel } from './boards.js';

const GLYPH = '<svg viewBox="0 0 20 14" aria-hidden="true"><rect x="1" y="2.5" width="12" height="9" rx="1.5"/><path d="M13.5 6 19 3v8l-5.5-3z"/></svg>';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function poleMeshes(list) {
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.15, 1, 8).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#59606b', roughness: 0.6, metalness: 0.4 }), list.length);
  const head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.75, 0.34, 0.36).translate(0.2, 0, 0), new THREE.MeshStandardMaterial({ color: '#d7dde5', roughness: 0.45, metalness: 0.2 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  list.forEach((c, k) => {
    m.compose(new THREE.Vector3(c.x, 0, -c.y), q.identity(), new THREE.Vector3(1, c.z, 1));
    pole.setMatrixAt(k, m);
    // aim down toward what the camera watches (heading a, about 25 degrees down)
    q.setFromAxisAngle(up, c.a).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.44));
    m.compose(new THREE.Vector3(c.x, c.z + 0.1, -c.y), q, new THREE.Vector3(1, 1, 1));
    head.setMatrixAt(k, m);
  });
  pole.castShadow = head.castShadow = true;
  return [pole, head];
}

export function createCameras({ scene, stage, mapView, root, layer, panelEl }) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const v = new THREE.Vector3();
  let list = [], playing = null;

  async function load() {
    const r = await fetch('journal/img/stills-meta.json');
    if (!r.ok) throw new Error(`stills-meta.json: HTTP ${r.status}`);
    const meta = await r.json();
    list = CAMS.map((c) => {
      const s = meta[c.best];
      return { id: c.id, name: c.name, x: s.pole.x, y: s.pole.y, z: s.pole.z, a: Math.atan2(s.truck.y - s.pole.y, s.truck.x - s.pole.x) };
    });
    group.add(...poleMeshes(list));
    layer.innerHTML = list.map((c, k) => `<button class="cam-mk" type="button" data-k="${k}" aria-label="${c.id}, play sample footage">${GLYPH}<span class="cam-tip"><b>${c.id}</b> ${esc(c.name)}<small>Position estimated · click to play</small></span></button>`).join('');
  }
  const ready = load().catch((e) => console.error('cameras:', e));

  function shown() {
    return root.dataset.cams === 'on' || root.dataset.journal === 'on';
  }

  function play(k) {
    const c = list[k];
    if (!c) return;
    playing = k;
    for (const b of layer.querySelectorAll('.cam-mk')) b.classList.toggle('on', +b.dataset.k === k);
    const all = clips(), clip = all.length ? all[k % all.length] : null;
    panelEl.innerHTML = `<header><b class="mono">${c.id}</b><span>${esc(c.name)}</span><button class="cam-x" type="button" aria-label="Close footage" title="Close (Esc)">✕</button></header>
      <div class="cam-frame">${clip ? `<video muted loop playsinline autoplay preload="auto" poster="${clipUrl(clip, 'poster') || ''}" src="${clipUrl(clip)}"></video>` : '<p class="cam-none">No footage in this copy</p>'}</div>
      <p class="cam-note">Sample footage · another site · mirrored</p>`;
    panelEl.hidden = false;
    const vid = panelEl.querySelector('video');
    if (vid) {
      vid.addEventListener('error', () => (panelEl.querySelector('.cam-frame').innerHTML = '<p class="cam-none">No footage in this copy</p>'), { once: true });
      vid.play?.().catch(() => {});
    }
  }

  function stop() {
    if (playing == null) return;
    playing = null;
    panelEl.querySelector('video')?.pause();
    panelEl.hidden = true;
    panelEl.innerHTML = '';
    for (const b of layer.querySelectorAll('.cam-mk.on')) b.classList.remove('on');
  }

  layer.addEventListener('click', (e) => {
    const b = e.target.closest('.cam-mk');
    if (!b) return;
    const k = +b.dataset.k;
    if (k === playing) stop();
    else footageReady.then(() => play(k));
  });
  panelEl.addEventListener('click', (e) => e.target.closest('.cam-x') && stop());
  window.addEventListener('keydown', (e) => e.key === 'Escape' && stop());

  return {
    ready,
    sync() {
      const on = shown();
      group.visible = on;
      layer.hidden = !on;
      if (!on) stop();
    },
    update() {
      if (layer.hidden || !list.length) return;
      const cam = stage.camera, w = stage.canvas.clientWidth, h = stage.canvas.clientHeight, lift = 1 - mapView.t;
      const frame = boardFrame(cam, 28 * lift), ref = cam.position.distanceTo(stage.controls.target);
      const marks = layer.children;
      for (let k = 0; k < list.length; k++) {
        const c = list[k];
        const p = new THREE.Vector3(c.x, (c.z + 0.5) * lift, -c.y);
        v.copy(p).project(cam);
        const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h;
        const off = v.z > 1 || x < -30 || y < -30 || x > w + 30 || y > h + 30 || !placeLabel(marks[k], p, frame, cam, w, h, { ref, min: 0.75, max: 1.5 });
        marks[k].style.visibility = off ? 'hidden' : '';
      }
    },
    play,
    stop,
    get list() {
      return list;
    },
  };
}
