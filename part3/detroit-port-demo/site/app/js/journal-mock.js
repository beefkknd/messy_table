// Mock truck: one scripted sample visit shown in context. A docked journal panel, the visit's path with numbered
// stops matching the timeline rows, the zones it used, and a gold stand-in truck at the selected stop.
// It never touches the simulated traffic or the camera; closing it removes everything.
// One button in the panel's head spreads the timeline onto the map as flags (journal-spread.js) and folds the panel to
// its head; it stays spread through any camera move or view switch until the button is pressed again.
import * as THREE from 'three';
import { rows } from '../journal/model.js';
import { renderPanel } from '../journal/panel.js';
import { footageReady } from '../journal/footage.js';
import { createSpread } from './journal-spread.js';

const NS = 'http://www.w3.org/2000/svg';
const R = 9;
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};

function standIn(asset, paint) {
  const g = new THREE.Group();
  for (const p of asset.parts) {
    const m = new THREE.Mesh(p.geometry, p.matName === 'paint' ? paint : p.material);
    if (p.owner !== 'base' && asset.pivots?.get(p.owner)) {
      m.matrixAutoUpdate = false;
      m.matrix.copy(asset.pivots.get(p.owner));
    }
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

export function createJournalMock({ stage, scene, mover, mapView, ui, fleet, site, root, panelEl, layer, cardLayer, onFold, openDetail }) {
  const { camera, controls } = stage;
  let on = false, loading = null, data = null, sel = null, panel = null;
  const v = new THREE.Vector3();
  let spread = null, lastT = mapView.t;

  const paint = new THREE.MeshStandardMaterial({ color: '#e3a72b', roughness: 0.42, metalness: 0.15, emissive: '#e3a72b', emissiveIntensity: 0.12 });
  const truck = new THREE.Group();
  const tractor = standIn(fleet.assets.get('tractor-long-nose'), paint);
  const trailer = standIn(fleet.assets.get('trailer-box'), paint);
  truck.add(tractor, trailer);
  truck.visible = false;
  scene.add(truck);
  const dt = fleet.dims.tractor, dc = fleet.dims['trailer-box'];

  async function load() {
    const get = (u) => fetch(u).then((r) => {
      if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
      return r.json();
    });
    const [path, meta] = await Promise.all([get('journal/sample-path.json'), get('journal/img/stills-meta.json')]);
    const booth = site.booths.find((b) => b.id === 'booth-c08');
    const h = (booth.heading_deg * Math.PI) / 180, fx = Math.cos(h), fy = Math.sin(h);
    const rect = [[-13, -3.6], [11, -3.6], [11, 3.6], [-13, 3.6]].map(([a, b]) => [booth.x + fx * a - fy * b, booth.y + fy * a + fx * b]);
    const pts = path.path.filter((_, k) => k % 2 === 0 && path.path[k][1] < 700);
    const probe = pts.filter((_, k) => k % 6 === 0);
    const stops = rows.map((r, i) => (r.gap ? null : { i, n: r.n, flag: !!r.flag, ...meta[r.still || r.at].truck })).filter(Boolean);
    const bay = path.map.bay_a, bc = bay.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    return {
      pts, stops, probe,
      zones: [
        { pts: rect, est: false, label: 'Primary booth 8', at: [booth.x - 26, booth.y - 8] },
        { pts: bay, est: true, label: 'Secondary bay A', sub: 'estimated zone', at: [bc[0] + 18, bc[1] - 14] },
      ],
    };
  }

  function project(x, y, z = 0) {
    v.set(x, z, -y).project(camera);
    const w = stage.canvas.clientWidth, hgt = stage.canvas.clientHeight;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * hgt, ok: v.z < 1 };
  }

  function draw() {
    if (!data) return;
    layer.replaceChildren();
    let d = '', pen = false;
    for (const [x, y] of data.pts) {
      const p = project(x, y, 0.2);
      if (!p.ok) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      pen = true;
    }
    for (const z of data.zones) {
      const ps = z.pts.map(([x, y]) => project(x, y, 0.2));
      if (ps.some((p) => !p.ok)) continue;
      layer.append(el('polygon', { points: ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '), class: `jm-zone${z.est ? ' est' : ''}` }));
    }
    layer.append(el('path', { d, class: 'jm-path-under' }), el('path', { d, class: 'jm-path' }));
    for (const z of data.zones) {
      const p = project(...z.at, 1);
      if (!p.ok) continue;
      const t = el('text', { x: p.x, y: p.y, class: 'jm-label', 'text-anchor': 'middle' }, z.label);
      if (z.sub) t.append(el('tspan', { x: p.x, dy: 13 }, z.sub));
      layer.append(t);
    }
    // numbered stops: a crowded one steps aside (alternating) with a leader line to its spot
    const placed = [], marks = [];
    for (const s of data.stops) {
      const p = project(s.x, s.y, 0.2);
      if (!p.ok) continue;
      let x = p.x, y = p.y, k = 0;
      while (placed.some((q) => Math.hypot(q.x - x, q.y - y) < 2 * R + 2) && k < 10) {
        k++;
        x = p.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (2 * R + 3);
        y = p.y - Math.ceil(k / 2) * 6;
      }
      placed.push({ x, y });
      const hot = spread?.mode === 'map' && spread.hotI === s.i;
      const g = el('g', { class: `jm-mk${s.flag ? ' flag' : ''}${s.i === sel ? ' sel' : ''}${hot ? ' hot' : ''}`, 'data-i': s.i, role: 'button', 'aria-label': `Stop ${s.n}` });
      if (hot) g.append(el('circle', { cx: x, cy: y, r: R + 6, class: 'jm-hot' }));
      if (k) g.append(el('line', { x1: p.x, y1: p.y, x2: x, y2: y, class: 'jm-leader' }));
      if (s.i === sel) g.append(el('circle', { cx: x, cy: y, r: R + 5, class: 'jm-halo' }));
      g.append(el('circle', { cx: x, cy: y, r: R, class: 'jm-dot' }), el('text', { x, y: y + 3.6, class: 'jm-num' }, s.n));
      marks.push(g);
    }
    marks.sort((a, b) => a.classList.contains('sel') + 2 * a.classList.contains('hot') - b.classList.contains('sel') - 2 * b.classList.contains('hot'));
    layer.append(...marks);
    if (truck.visible) {
      const p = project(tractor.position.x, -tractor.position.z, 6.5);
      p.y -= 18;
      if (p.ok) {
        const w = 82;
        layer.append(el('rect', { x: p.x - w / 2, y: p.y - 26, width: w, height: 17, rx: 2, class: 'jm-truckbg' }), el('text', { x: p.x, y: p.y - 14, 'text-anchor': 'middle', class: 'jm-truck' }, 'Mock truck'));
      }
    }
  }

  function placeTruck(s) {
    const c = Math.cos(s.h), sn = Math.sin(s.h);
    tractor.position.set(s.x, -(dt.ground || 0), -s.y);
    tractor.rotation.y = s.h;
    trailer.position.set(s.x + c * dt.kingpin, -(dc.ground || 0), -(s.y + sn * dt.kingpin));
    trailer.rotation.y = s.h;
    truck.visible = true;
  }

  function select(i, from) {
    const s = data?.stops.find((x) => x.i === i);
    if (!s) return;
    sel = i;
    panel?.select(i);
    placeTruck(s);
    if (from === 'card') return; // an event opened from its flag comes forward where it is; the view stays
    if (mapView.mode === '2d') mapView.centreOn(s.x, s.y, 1500);
    else mover.flyToPoint(s.x, s.y, 120);
  }

  // A row click raises that event's flag and keeps it up (a second click lowers it); the camera moves only when the
  // spot is out of view, and keeps its distance so the flag reads.
  function pinRow(i) {
    const s = data?.stops.find((x) => x.i === i);
    if (!s || !spread) return;
    const p = project(s.x, s.y, 0), st = spread.measure();
    const inView = p.ok && p.x > st.x0 && p.x < st.x1 && p.y > st.y0 && p.y < st.y1;
    const d = camera.position.distanceTo(controls.target), dist = inView || mapView.mode === '2d' ? d : Math.min(900, Math.max(260, d));
    const up = spread.pin(i, undefined, dist);
    panel?.markPins(spread.pins);
    if (!up) return;
    sel = i;
    panel?.select(i);
    placeTruck(s);
    if (inView) return;
    if (mapView.mode === '2d') mapView.centreOn(s.x, s.y);
    else mover.flyToPoint(s.x, s.y, dist);
  }

  function makeSpread() {
    spread = createSpread({
      layer: cardLayer, stage, scene, panelEl, mapView, stops: data.stops,
      onOpen: (i) => select(i, 'card'),
      onDetail: (i) => openDetail(i),
      onUnpin: () => panel?.markPins(spread.pins),
      // a grown flag needs dy more pixels below it: ease the view so the scene moves up by that much
      onRoom: (dy) => {
        const W = stage.canvas.clientWidth, H = stage.canvas.clientHeight;
        const a = groundAt(W / 2, H / 2), b = groundAt(W / 2, H / 2 + dy);
        if (!a || !b) return;
        const shift = b.sub(a);
        if (mapView.mode === '2d') return mapView.centreOn(controls.target.x + shift.x, -(controls.target.z + shift.z));
        mover.fly(camera.position.clone().add(shift).toArray(), controls.target.clone().add(shift).toArray(), camera.fov);
      },
      fly: (p, dist) => {
        if (mapView.mode === '2d') return mapView.centreOn(p.x, -p.z, dist);
        const off = camera.position.clone().sub(controls.target).setLength(dist);
        mover.fly(p.clone().add(off).toArray(), p.toArray(), camera.fov);
      },
    });
    spread.settled = () => mapView.t % 1 === 0 && mover.remaining < 0.03 * camera.position.distanceTo(controls.target);
  }

  // Spread and collect leave the camera where he is: flags are planted for his current view, the rest show as edge dots.
  function setSpread(on) {
    if (!spread || on === (spread.mode === 'map')) return;
    panel?.setSpread(on);
    onFold?.();
    if (on) spread.spread();
    else spread.gather();
  }

  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function groundAt(px, py) {
    ray.setFromCamera(new THREE.Vector2((px / stage.canvas.clientWidth) * 2 - 1, 1 - (py / stage.canvas.clientHeight) * 2), camera);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }
  async function open() {
    if (on) return;
    on = true;
    await footageReady;
    if (!on) return;
    panel = renderPanel(panelEl, {
      kicker: 'Mock truck',
      onDetail: () => openDetail(null),
      onClose: () => ui.setItem('journal', false),
      onRow: (i) => pinRow(i),
      onSpread: () => setSpread(spread?.mode !== 'map'),
      onHover: (i) => spread?.peek(i),
    });
    try {
      data = data || (await (loading ||= load()));
    } catch (e) {
      console.error(e);
      panelEl.querySelector('.p-h small').textContent = `Path could not load: ${e.message}`;
      return;
    }
    if (!on) return;
    if (!spread) makeSpread();
    sel = null; // the view stays where he was looking: the route and the panel just appear
  }

  function close() {
    if (!on) return;
    on = false;
    truck.visible = false;
    sel = null;
    spread?.clear();
    panel?.setSpread(false);
    onFold?.();
    layer.replaceChildren();
  }

  // the layer is redrawn every frame, so a click (down and up on one node) would miss: act on pointerdown.
  // Spread, a road mark opens its event's card as its board does.
  // A road mark always brings up its event's flag: raised if it is down (main view), grown once it is up.
  layer.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.jm-mk');
    if (!g || !spread) return;
    const i = +g.dataset.i;
    if (spread.mode !== 'map' && !spread.pins.has(i)) return pinRow(i);
    if (spread.openI !== i) spread.setOpen(i);
    select(i, 'card');
  });
  // hover ties a road mark and its board, in both directions
  window.addEventListener('pointermove', (e) => {
    if (spread?.mode !== 'map') return spread?.hotI != null && spread.setHot(null);
    const el = e.target.closest?.('.fl-board:not(.peek), .jm-mk');
    spread.setHot(el ? +el.dataset.i : null);
  });

  return {
    sync() {
      if (root.dataset.journal === 'on') open();
      else close();
    },
    relayout() {
      spread?.measure();
      spread?.replant();
    },
    update(dt) {
      if (!on || !data) return;
      // a finished 2D / 3D switch re-plants the flags for the new view
      if (mapView.t !== lastT && mapView.t % 1 === 0) requestAnimationFrame(() => spread.replant());
      lastT = mapView.t;
      draw();
      spread.update(dt);
    },
    get active() {
      return on;
    },
    select,
  };
}
