// Site plan for the journal: the app's backdrop, zones, cameras, the vehicle's path and numbered stops that match the
// timeline rows. SVG units are site metres with y flipped (svg y = -site y). Markers and text keep their pixel size.
const NS = 'http://www.w3.org/2000/svg';
const BACKDROP = { href: '../data/gordie-howe/backdrop.png', x: -1913.0, y: -1532.9, w: 4122.9, h: 3887.8 };
const OVERVIEW = [-372, -660, 940, 1250];
const R = 9;

const pts = (list) => list.map(([x, y]) => `${x.toFixed(1)},${(-y).toFixed(1)}`).join(' ');
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};

export function createMap(section, { pathData, meta, rows, cameras }, onPick) {
  const m = pathData.map;
  section.innerHTML = `
    <h2 id="h-map">Site plan <small>path estimated between sightings</small></h2>
    <div class="j-mapbox">
      <svg class="j-svg" viewBox="${OVERVIEW.join(' ')}" role="img" aria-label="Site plan with the vehicle's path and numbered events"></svg>
      <button class="j-btn small j-reset" type="button" hidden>Whole visit</button>
    </div>
    <ul class="j-maplegend">
      <li><i class="k-path"></i>Vehicle path</li><li><i class="k-stop"></i>Event (row #)</li><li><i class="k-flag"></i>Needs review</li>
      <li><i class="k-cam"></i>Camera (position estimated)</li><li><i class="k-zone"></i>Zone</li><li><i class="k-est"></i>Estimated zone</li>
    </ul>`;
  const svg = section.querySelector('svg'), reset = section.querySelector('.j-reset');
  const defs = el('defs');
  defs.innerHTML = `<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="j-hatch"/></pattern>`;
  svg.append(defs);

  const base = el('g', { class: 'm-base' });
  base.append(el('image', { href: BACKDROP.href, x: BACKDROP.x, y: BACKDROP.y, width: BACKDROP.w, height: BACKDROP.h, preserveAspectRatio: 'none', class: 'm-backdrop' }));
  base.append(el('rect', { x: -5000, y: -5000, width: 10000, height: 10000, class: 'm-wash' }));
  base.append(el('polygon', { points: pts(m.plaza), class: 'm-plaza' }));
  for (const b of m.buildings) base.append(el('polygon', { points: pts(b.outline), class: b.name ? 'm-bld named' : 'm-bld' }));
  base.append(el('polyline', { points: pts(m.booths.map((b) => [b[0], b[1]])), class: 'm-boothline' }));
  for (const b of m.booths) base.append(el('rect', { x: b[0] - 1.6, y: -b[1] - 1.6, width: 3.2, height: 3.2, class: b[2] === '08' ? 'm-booth me' : 'm-booth' }));
  base.append(el('polygon', { points: pts(m.bay_a), class: 'm-bay' }));
  base.append(el('polyline', { points: pts(m.gate), class: 'm-gate' }));
  const path = pathData.path;
  base.append(el('polyline', { points: pts(path), class: 'm-path-under' }));
  base.append(el('polyline', { points: pts(path), class: 'm-path' }));
  svg.append(base);
  const top = el('g', { class: 'm-top' });
  svg.append(top);

  const markers = rows.map((r, i) => (r.gap ? null : { i, n: r.n, flag: !!r.flag, ...meta[r.still || r.at].truck })).filter(Boolean);
  const camPose = cameras.map((c) => {
    const s = meta[c.best];
    return { id: c.id, x: s.pole.x, y: s.pole.y, a: Math.atan2(s.truck.y - s.pole.y, s.truck.x - s.pole.x) };
  });
  const nii = m.buildings.find((b) => /Inspection/.test(b.name || ''));
  const niiC = nii.outline.reduce((a, p) => [a[0] + p[0] / nii.outline.length, a[1] + p[1] / nii.outline.length], [0, 0]);
  const bayC = m.bay_a.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
  const exitPt = path.find((p) => p[1] > 640) || path[path.length - 1];
  const labels = [
    { x: m.booths[0][0] - 8, y: m.booths[0][1] + 2, t: 'Primary booth line', s: 'commercial lanes 1–15', anchor: 'end' },
    { x: bayC[0] + 26, y: bayC[1] - 26, t: 'Secondary bay A', s: 'estimated zone', anchor: 'start' },
    { x: niiC[0] - 52, y: niiC[1] + 40, t: 'Non-intrusive Inspection Bldg', anchor: 'end' },
    { x: m.gate[1][0] + 10, y: m.gate[1][1], t: 'Exit gate', s: 'toward I-75 North', anchor: 'start' },
    { x: path[0][0] + 14, y: path[0][1] + 4, t: 'From the bridge', anchor: 'start' },
    { x: exitPt[0] - 10, y: 632, t: '↑ to I-75 North', anchor: 'end' },
  ];

  let vb = [...OVERVIEW], sel = null, hov = null, anim = null;

  function draw() {
    const k = vb[2] / Math.max(1, svg.clientWidth || 420);
    top.replaceChildren();
    for (const c of camPose) {
      const L = 46, s = 0.42, g = el('g', { class: 'm-cam' });
      const p = (a, l) => `${(c.x + Math.cos(a) * l).toFixed(1)},${(-(c.y + Math.sin(a) * l)).toFixed(1)}`;
      g.append(el('polygon', { points: `${c.x},${-c.y} ${p(c.a - s, L)} ${p(c.a + s, L)}`, class: 'm-cone' }));
      g.append(el('rect', { x: c.x - 3.2 * k, y: -c.y - 3.2 * k, width: 6.4 * k, height: 6.4 * k, class: 'm-camdot' }));
      g.append(el('text', { x: c.x - Math.cos(c.a) * 8 * k, y: -c.y + Math.sin(c.a) * 8 * k + 3.4 * k, 'font-size': 9.5 * k, 'text-anchor': Math.cos(c.a) > 0 ? 'end' : 'start', class: 'm-camtxt' }, c.id.slice(4)));
      top.append(g);
    }
    for (const l of labels) {
      const t = el('text', { x: l.x, y: -l.y, 'font-size': 11 * k, 'text-anchor': l.anchor, class: 'm-label' }, l.t);
      if (l.s) t.append(el('tspan', { x: l.x, dy: 12 * k, 'font-size': 9.5 * k, class: 'm-sub' }, l.s));
      top.append(t);
    }
    // keep numbered markers apart at this zoom: push a crowded one out along the path normal, alternating sides
    const placed = [];
    for (const mk of markers) {
      let px = mk.x, py = mk.y, step = 0;
      const nx = -Math.sin(mk.h), ny = Math.cos(mk.h);
      while (placed.some((q) => Math.hypot(q.x - px, q.y - py) < (2 * R + 2) * k) && step < 8) {
        step++;
        const side = step % 2 ? 1 : -1, d = Math.ceil(step / 2) * (2 * R + 3) * k;
        px = mk.x + nx * d * side;
        py = mk.y + ny * d * side;
      }
      placed.push({ x: px, y: py });
      const g = el('g', { class: `m-mk${mk.flag ? ' flag' : ''}${mk.i === sel ? ' sel' : ''}${mk.i === hov ? ' hov' : ''}`, 'data-i': mk.i, tabindex: 0, role: 'button', 'aria-label': `Event ${mk.n}` });
      if (step) g.append(el('line', { x1: mk.x, y1: -mk.y, x2: px, y2: -py, class: 'm-leader' }));
      g.append(el('circle', { cx: mk.x, cy: -mk.y, r: 2.2 * k, class: 'm-anchor' }));
      if (mk.i === sel) g.append(el('circle', { cx: px, cy: -py, r: (R + 5) * k, class: 'm-halo' }));
      g.append(el('circle', { cx: px, cy: -py, r: R * k, class: 'm-dot' }));
      g.append(el('text', { x: px, y: -py + 3.6 * k, 'font-size': 10 * k, 'text-anchor': 'middle', class: 'm-num' }, mk.n));
      mk.el = g;
      top.append(g);
    }
    const order = markers.filter((x) => x.i === sel || x.i === hov).map((x) => x.el);
    for (const g of order) top.append(g);
  }

  function setVB(v) {
    vb = v;
    svg.setAttribute('viewBox', v.map((n) => n.toFixed(2)).join(' '));
    draw();
  }

  function fly(to) {
    cancelAnimationFrame(anim);
    const from = [...vb], t0 = performance.now(), T = 520;
    const step = (now) => {
      const u = Math.min(1, (now - t0) / T), e = 1 - Math.pow(1 - u, 3);
      setVB(from.map((a, j) => a + (to[j] - a) * e));
      if (u < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
    reset.hidden = to === OVERVIEW;
  }

  svg.addEventListener('click', (e) => {
    const g = e.target.closest('.m-mk');
    if (g) onPick(+g.dataset.i);
  });
  svg.addEventListener('keydown', (e) => {
    const g = e.target.closest('.m-mk');
    if (g && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onPick(+g.dataset.i);
    }
  });
  svg.addEventListener('pointerover', (e) => {
    const g = e.target.closest('.m-mk');
    const i = g ? +g.dataset.i : null;
    if (i !== hov) {
      hov = i;
      draw();
      for (const tr of document.querySelectorAll('#timeline tr[data-i]')) tr.classList.toggle('hov', +tr.dataset.i === i);
    }
  });
  reset.onclick = () => fly(OVERVIEW);
  window.addEventListener('beforeprint', () => {
    cancelAnimationFrame(anim);
    setVB([...OVERVIEW]);
  });
  new ResizeObserver(() => draw()).observe(svg);
  draw();

  return {
    select(i) {
      sel = i;
      const mk = markers.find((x) => x.i === i);
      if (!mk) return draw();
      const w = 300, h = w * (OVERVIEW[3] / OVERVIEW[2]);
      fly([mk.x - w / 2, -mk.y - h / 2, w, h]);
    },
    hover(i) {
      const v = Number.isFinite(i) ? i : null;
      if (v === hov) return;
      hov = v;
      draw();
    },
    reset: () => fly(OVERVIEW),
  };
}
