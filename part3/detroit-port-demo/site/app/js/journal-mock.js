// Mock truck: one scripted sample visit shown in context. A docked journal panel, the visit's path with numbered
// stops matching the timeline rows, the zones it used, and a gold stand-in truck at the selected stop.
// It never touches the simulated traffic; closing it removes everything and puts the camera back.
import * as THREE from 'three';
import { rows } from '../journal/model.js';
import { renderPanel } from '../journal/panel.js';

const NS = 'http://www.w3.org/2000/svg';
const FRAME = { x: 90, y: 30 };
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

export function createJournalMock({ stage, scene, mover, mapView, ui, fleet, site, root, panelEl, layer }) {
  const { camera, controls } = stage;
  let on = false, loading = null, data = null, sel = null, saved = null, panel = null;
  const v = new THREE.Vector3();

  const paint = new THREE.MeshStandardMaterial({ color: '#e3a72b', roughness: 0.42, metalness: 0.15, emissive: '#e3a72b', emissiveIntensity: 0.12 });
  const truck = new THREE.Group();
  const tractor = standIn(fleet.assets.get('tractor-long-nose'), paint);
  const trailer = standIn(fleet.assets.get('trailer-container'), paint);
  truck.add(tractor, trailer);
  truck.visible = false;
  scene.add(truck);
  const dt = fleet.dims.tractor, dc = fleet.dims['trailer-container'];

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
    const stops = rows.map((r, i) => (r.gap ? null : { i, n: r.n, flag: !!r.flag, ...meta[r.still || r.at].truck })).filter(Boolean);
    const bay = path.map.bay_a, bc = bay.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    return {
      pts, stops,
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
      const g = el('g', { class: `jm-mk${s.flag ? ' flag' : ''}${s.i === sel ? ' sel' : ''}`, 'data-i': s.i, role: 'button', 'aria-label': `Stop ${s.n}` });
      if (k) g.append(el('line', { x1: p.x, y1: p.y, x2: x, y2: y, class: 'jm-leader' }));
      if (s.i === sel) g.append(el('circle', { cx: x, cy: y, r: R + 5, class: 'jm-halo' }));
      g.append(el('circle', { cx: x, cy: y, r: R, class: 'jm-dot' }), el('text', { x, y: y + 3.6, class: 'jm-num' }, s.n));
      marks.push(g);
    }
    marks.sort((a, b) => a.classList.contains('sel') - b.classList.contains('sel'));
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
    if (mapView.mode === '2d') mapView.centreOn(s.x, s.y, 1500);
    else mover.flyToPoint(s.x, s.y, 120);
  }

  function frameVisit() {
    if (mapView.mode === '2d') return mapView.centreOn(FRAME.x, FRAME.y, 7600);
    mover.fly([FRAME.x - 380, 1050, -FRAME.y + 820], [FRAME.x + 10, 0, -FRAME.y - 40], 42);
  }

  async function open() {
    if (on) return;
    on = true;
    saved = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov, dist: camera.position.distanceTo(controls.target) };
    panel = renderPanel(panelEl, {
      kicker: 'Mock truck',
      onOpen: () => (location.href = 'journal-mock.html?from=site'),
      onInspect: () => (location.href = 'journal-mock.html?from=site&inspect=full'),
      onClose: () => ui.setItem('journal', false),
      onRow: (i) => select(i, 'panel'),
    });
    try {
      data = data || (await (loading ||= load()));
    } catch (e) {
      console.error(e);
      panelEl.querySelector('.p-h small').textContent = `Path could not load: ${e.message}`;
      return;
    }
    if (!on) return;
    sel = null;
    frameVisit();
  }

  function close() {
    if (!on) return;
    on = false;
    truck.visible = false;
    sel = null;
    layer.replaceChildren();
    if (!saved) return;
    if (mapView.mode === '2d') mapView.centreOn(saved.target.x, -saved.target.z, saved.dist);
    else mover.fly(saved.pos.toArray(), saved.target.toArray(), saved.fov);
  }

  // the layer is redrawn every frame, so a click (down and up on one node) would miss: act on pointerdown
  layer.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.jm-mk');
    if (g) select(+g.dataset.i, 'map');
  });

  return {
    sync() {
      if (root.dataset.journal === 'on') open();
      else close();
    },
    update() {
      if (on) draw();
    },
    get active() {
      return on;
    },
    select,
  };
}
