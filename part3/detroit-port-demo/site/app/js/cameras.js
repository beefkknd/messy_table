// The journal's pole cameras on the site: a slim pole and camera head in the scene (positions estimated, as in the
// journal stills), a quiet plate standing over each head (a board, boards.js; flat on the map), and a wall of players
// for sample footage, one tile per camera clicked.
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
  let list = [];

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

  // The video wall: each camera clicked adds a tile; at most maxPlaying play at once (the rest hold their poster with a
  // play mark), tiles not on screen and every tile while the tab is hidden are paused. Clips are shared out by index.
  const tiles = new Map(); // camera index -> { el, video, wantPlay, seen }
  const playing = []; // camera indexes in play order, oldest first
  let maxPlaying = 6; // tiles playing at once, the rest hold their poster
  let covered = false; // the dossier layer is over the page
  panelEl.classList.add('cam-wall');

  // Wall shapes with no empty cell: columns, rows and whether the newest tile spans 2 by 2 (a bigger 16:9 tile).
  const SHAPES = { 1: [1, 1, 0], 2: [2, 1, 0], 3: [1, 3, 0], 4: [2, 2, 0], 5: [4, 2, 1], 6: [3, 2, 0], 7: [5, 2, 1], 8: [4, 2, 0], 9: [3, 3, 0], 10: [5, 2, 0] };
  const GAP = 4, PAD = 8, HEAD = 36, FOOT = 24;
  let expanded = false, newest = null, restored = false;
  // The wall outlives page loads in this tab (the dossier and back): same cameras, same order, same size.
  const MEMORY = 'port-camera-wall';

  // Size the cells so the wall fits its box (normal, or twice that when expanded, as far as the window allows) and hugs
  // its tiles exactly; every tile keeps the film's 16:9.
  function layout() {
    const n = tiles.size;
    remember();
    panelEl.hidden = !n;
    panelEl.querySelector('.cw-count').textContent = `${n} camera${n === 1 ? '' : 's'}`;
    for (const b of layer.querySelectorAll('.cam-mk')) b.classList.toggle('on', tiles.has(+b.dataset.k));
    const btn = panelEl.querySelector('.cw-grow');
    btn.textContent = expanded ? 'Normal size' : 'Expand';
    btn.setAttribute('aria-pressed', String(expanded));
    if (!n) return;
    const [C, R, big] = SHAPES[Math.min(n, 10)] || [Math.ceil(Math.sqrt(n)), Math.ceil(n / Math.ceil(Math.sqrt(n))), 0];
    const jp = document.getElementById('jpanel'), right = jp && getComputedStyle(jp).display !== 'none' ? jp.getBoundingClientRect().left : innerWidth - 24; // clear of the edge tab
    const left = panelEl.getBoundingClientRect().left || 10;
    const bottom = parseFloat(getComputedStyle(panelEl).bottom) || 12;
    // a wall that reaches under the corner radar stops below it
    const radar = document.getElementById('radar')?.getBoundingClientRect();
    const top = radar && radar.width && left < radar.right && right > radar.left ? radar.bottom + 10 : 68;
    const roomW = right - left - 16 - 2 * PAD - (C - 1) * GAP, roomH = innerHeight - top - bottom - HEAD - FOOT - (R - 1) * GAP;
    const k = expanded ? 2 : 1;
    const wantW = Math.min(760 * k, roomW + (C - 1) * GAP) - (C - 1) * GAP, wantH = Math.min(440 * k, roomH);
    // never narrower than its head line needs (a single column of three would otherwise squeeze it)
    const cw = Math.max(80, Math.ceil((300 - (C - 1) * GAP) / C), Math.floor(Math.min(wantW / C, ((wantH / R) * 16) / 9, 300 * k)));
    const ch = Math.round((cw * 9) / 16);
    panelEl.style.setProperty('--cols', String(C));
    panelEl.style.setProperty('--cw', `${cw}px`);
    panelEl.style.setProperty('--ch', `${ch}px`);
    panelEl.style.width = `${C * cw + (C - 1) * GAP + 2 * PAD}px`;
    const bigK = big ? (tiles.has(newest) ? newest : [...tiles.keys()].at(-1)) : null;
    for (const [key, t] of tiles) {
      t.el.classList.toggle('big', key === bigK);
      t.el.style.order = key === bigK ? '-1' : '';
    }
  }
  window.addEventListener('resize', () => tiles.size && layout());

  function setPlaying(k, on) {
    const t = tiles.get(k);
    if (!t?.video) return;
    const at = playing.indexOf(k);
    if (on) {
      if (at < 0) playing.push(k);
      while (playing.length > maxPlaying) hold(playing[0]);
    } else if (at >= 0) playing.splice(at, 1);
    t.wantPlay = on;
    t.el.classList.toggle('held', !on);
    sync(k);
  }
  function hold(k) {
    setPlaying(k, false);
  }
  // a tile plays only when wanted, on screen and the tab visible
  function sync(k) {
    const t = tiles.get(k);
    if (!t?.video) return;
    const run = t.wantPlay && t.seen && !document.hidden && !covered;
    if (run) {
      if (t.video.preload !== 'auto') {
        t.video.preload = 'auto';
        t.video.src = t.src;
      }
      t.video.play?.().catch(() => {});
    } else t.video.pause();
  }
  const seenObs = new IntersectionObserver((list) => {
    for (const e of list) {
      const k = +e.target.dataset.k, t = tiles.get(k);
      if (!t) continue;
      t.seen = e.isIntersecting;
      sync(k);
    }
  }, { threshold: 0.15 });
  document.addEventListener('visibilitychange', () => tiles.forEach((_, k) => sync(k)));

  function add(k) {
    const c = list[k];
    if (!c || tiles.has(k)) return;
    const all = clips(), clip = all.length ? all[k % all.length] : null;
    const el = document.createElement('figure');
    el.className = 'cw-tile';
    el.dataset.k = k;
    el.innerHTML = `<figcaption><b class="mono">${c.id}</b><span>${esc(c.name)}</span><button class="cw-x" type="button" aria-label="Close ${c.id}" title="Close">✕</button></figcaption>
      <div class="cam-frame">${clip ? `<video muted loop playsinline preload="none" poster="${clipUrl(clip, 'poster') || ''}"></video><button class="cw-play" type="button" aria-label="Play ${c.id}">▶</button>` : '<p class="cam-none">No footage in this copy</p>'}</div>`;
    panelEl.querySelector('.cw-grid').append(el);
    const video = el.querySelector('video');
    const t = { el, video, src: clip ? clipUrl(clip) : null, wantPlay: false, seen: true };
    tiles.set(k, t);
    newest = k;
    if (video) video.addEventListener('error', () => (el.querySelector('.cam-frame').innerHTML = '<p class="cam-none">No footage in this copy</p>'), { once: true });
    seenObs.observe(el);
    layout();
    setPlaying(k, true);
  }

  function remove(k) {
    const t = tiles.get(k);
    if (!t) return;
    setPlaying(k, false);
    seenObs.unobserve(t.el);
    t.video?.removeAttribute('src');
    t.video?.load();
    t.el.remove();
    tiles.delete(k);
    layout();
  }
  function stop() {
    for (const k of [...tiles.keys()]) remove(k);
  }

  panelEl.innerHTML = `<header class="cw-head"><b>Camera wall</b><span class="cw-count"></span><button class="cw-grow j-btn small" type="button" aria-pressed="false">Expand</button><button class="cw-all j-btn small" type="button">Close all</button></header>
    <div class="cw-grid"></div><p class="cam-note">Sample footage · another site · mirrored</p>`;
  layout();

  // The wall closes only by his own hand (a tile's ✕, Close all). A camera already on the wall is pointed out, not closed.
  layer.addEventListener('click', (e) => {
    const b = e.target.closest('.cam-mk');
    if (!b) return;
    const k = +b.dataset.k, t = tiles.get(k);
    if (!t) return footageReady.then(() => add(k));
    t.el.classList.remove('flash');
    void t.el.offsetWidth;
    t.el.classList.add('flash');
  });
  panelEl.addEventListener('click', (e) => {
    if (e.target.closest('.cw-all')) return stop();
    if (e.target.closest('.cw-grow')) {
      expanded = !expanded;
      return layout();
    }
    const tile = e.target.closest('.cw-tile');
    if (!tile) return;
    const k = +tile.dataset.k;
    if (e.target.closest('.cw-x')) return remove(k);
    if (e.target.closest('.cw-play, video')) setPlaying(k, !tiles.get(k).wantPlay);
  });

  function remember() {
    if (!restored) return; // until the saved wall is back, an empty wall must not overwrite it
    try {
      sessionStorage.setItem(MEMORY, JSON.stringify({ keys: [...tiles.keys()], expanded }));
    } catch {
      /* a convenience */
    }
  }
  Promise.all([ready, footageReady]).then(() => {
    let m = null;
    try {
      m = JSON.parse(sessionStorage.getItem(MEMORY) || 'null');
    } catch {
      m = null;
    }
    restored = true;
    if (!m || !Array.isArray(m.keys)) return;
    expanded = !!m.expanded;
    for (const k of m.keys) if (Number.isInteger(k) && list[k]) add(k);
    remember();
  });

  return {
    ready,
    sync() {
      const on = shown();
      group.visible = on;
      layer.hidden = !on; // the marks follow the menu; the wall does not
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
    add,
    remove,
    stop,
    get playing() {
      return playing.length;
    },
    // pause every tile while the dossier covers the page, and resume them after
    setCovered(on) {
      covered = on;
      tiles.forEach((_, k) => sync(k));
    },
    get maxPlaying() {
      return maxPlaying;
    },
    set maxPlaying(n) {
      maxPlaying = Math.max(1, n | 0);
    },
    get list() {
      return list;
    },
  };
}
