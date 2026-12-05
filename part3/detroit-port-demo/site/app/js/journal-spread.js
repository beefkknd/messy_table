// Spread view for the mock truck: the visit's events as flags planted in the scene. Each flag is a pole standing near
// its events with their boards stacked on top (DOM boards drawn through the camera's perspective, see boards.js) and a
// ground line from each event's spot to the pole. Flags are planted once, from the view they spread into, so they stay
// put while the camera moves; a flag out of view becomes a dot on the screen edge pointing to it. In the list, a hovered
// row peeks its flag and a clicked row pins it up (several at once) until the row or the flag's own close lowers it.
import * as THREE from 'three';
import { rows } from '../journal/model.js';
import { closeUp, siteStill, clipHtml, startClips } from '../journal/footage.js';
import { boardFrame, boardQuad, quadMatrix, quadBox, toScreen, pxPerMetre } from './boards.js';

const BW = 280, BH = 80, GAP = 6; // board layout size, px
const S0 = 0.85; // planted board size on screen, share of the layout size, at the anchors' typical depth
const MIN_W = 170, MAX_S = 2.2; // smallest board width (px) and largest scale on screen
const POLE_PX = 48; // pole height when planted, screen px
const LINK = 90; // anchors closer than this (px) share a pole
const PER_POLE = 4; // a bigger group is split, in event order, over neighbouring poles
const OPEN_W = 320, OMEGA = 9, RISE = 0.45;
const SVG = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ease = (x) => x * x * (3 - 2 * x);
const Y = new THREE.Vector3(0, 1, 0);

// A board is the flag's one element: a head line (picture, number, time, title, ✕) and, when grown, a body below it.
function boardHtml(r) {
  const thumb = r.still ? `<img class="fl-shot" src="${closeUp(r.still)}" alt="">` : '<span class="fl-shot j-oprthumb">OPR</span>';
  return `<div class="fl-head">${thumb}<span class="fl-txt"><span class="fl-top"><b class="p-n">${r.n}</b><span class="mono">${r.t}</span>${r.flag ? '<em class="j-review">Review</em>' : ''}</span><span class="fl-ev">${esc(r.event)}</span></span>
    <button class="fl-x" type="button" aria-label="Close" title="Close">✕</button></div>`;
}

function bodyHtml(r) {
  const src = r.opr ? 'Entered by operator' : `${esc(r.src)} <b class="mono">${r.conf != null ? r.conf.toFixed(2) : ''}</b>`;
  return `<div class="sp-body">
    ${clipHtml(r.still, { opr: r.opr, cam: r.cam })}
    <div class="sp-where">${r.still ? `<figure><img src="${siteStill(r.still)}" alt="Where on the site"><figcaption>Where on the site · simulated view</figcaption></figure>` : '<span class="j-oprthumb">OPR</span>'}
      <dl><div><dt>Place</dt><dd>${esc(r.where)}${r.until ? ` <span class="mono">${r.t}–${r.until}</span>` : ''}</dd></div><div><dt>Camera</dt><dd class="mono">${r.cam || 'entered by operator'}</dd></div><div><dt>Source</dt><dd>${src}</dd></div></dl></div>
    ${r.flag || r.note ? `<p class="sp-note${r.flag ? ' flag' : ''}">${esc(r.flag || r.note)}</p>` : ''}
    <div class="sp-acts"><button class="j-btn small primary sp-detail" type="button">Detail</button><small>full dossier at this event</small></div></div>`;
}

const area = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 10) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 10);
const outside = (a, s) => (a.x1 - a.x0) * (a.y1 - a.y0) - area(a, { x0: s.x0 + 10, y0: s.y0 + 10, x1: s.x1 - 10, y1: s.y1 - 10 });

// stops: [{ i, n, flag, x, y }] in site metres. fly(point, dist) moves the camera to look at a world point.
export function createSpread({ layer, stage, scene, panelEl, mapView, stops, onOpen, onDetail, onUnpin, onRoom, fly }) {
  const { camera } = stage;
  const stageEl = document.getElementById('stage');
  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add('sp-lines');
  layer.append(svg);
  const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#1e2f5e', roughness: 0.5, metalness: 0.3 }), 32);
  poles.count = 0;
  poles.frustumCulled = false;
  scene.add(poles);
  const ray = new THREE.Raycaster(), ground0 = new THREE.Plane(Y, 0), ndc = new THREE.Vector2(), M = new THREE.Matrix4(), Q = new THREE.Quaternion();
  const byI = new Map(stops.map((s) => [s.i, s]));
  let flags = [], mode = 'list', openI = null, grow = null, pendingSince = 0, safe = null, peekI = null, stamp = 0, hotI = null;
  const pins = new Set();
  const rest = { key: '', still: 0, moved: false, tries: 0, again: 0 };
  const hotLine = document.createElementNS(SVG, 'line');
  hotLine.classList.add('fl-tie');
  svg.append(hotLine);

  // Free part of the stage: below the bar (and the folded head, as an obstacle), right of the live panel, above the stats.
  function measure() {
    const st = stageEl.getBoundingClientRect();
    const vis = (id) => {
      const el = document.getElementById(id);
      return el && getComputedStyle(el).display !== 'none' ? el.getBoundingClientRect() : null;
    };
    const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    const p = vis('jpanel'), l = vis('live'), b = vis('simstats');
    const folded = panelEl.classList.contains('folded');
    safe = { x0: (l ? l.right : st.left) + 12 - st.left, y0: top + 12 - st.top, x1: (p && !folded ? p.left : st.right) - 12 - st.left, y1: (b ? b.top : st.bottom) - 12 - st.top };
    // the folded head ends at its spread bar (measured from the bar, so it holds while the fold animates)
    const bar = folded && panelEl.querySelector('.p-spreadbar')?.getBoundingClientRect();
    safe.head = p && bar ? { x0: p.left - st.left, y0: p.top - st.top, x1: p.right - st.left, y1: bar.bottom + 2 - st.top } : null;
    // the corner radar: no flag is planted or left under it
    const rd = vis('radar');
    safe.radar = rd && rd.width ? { x0: rd.left - 6 - st.left, y0: rd.top - 6 - st.top, x1: rd.right + 6 - st.left, y1: rd.bottom + 6 - st.top } : null;
    return safe;
  }
  // where the route is framed: the free part beside or below the folded head
  function frameRect() {
    const s = measure();
    if (!s.head) return s;
    // the larger of: the band below the head, or the column left of the head (and of the radar above it)
    const below = { ...s, y0: Math.max(s.y0, s.head.y1 + 12) }, beside = { ...s, x1: Math.min(s.x1, s.head.x0 - 12) };
    const size = (r) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);
    return size(beside) > size(below) ? beside : below;
  }

  const size = () => [stageEl.clientWidth, stageEl.clientHeight];
  function onGround(px, py, W, H) {
    ndc.set((px / W) * 2 - 1, 1 - (py / H) * 2);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(ground0, new THREE.Vector3());
  }
  const anchor = (i) => {
    const s = byI.get(i);
    return new THREE.Vector3(s.x, 0.2, -s.y);
  };
  const tilt = () => 28 * (1 - mapView.t);

  // Boards of a flag, bottom board last event; me = metres per layout px after the size limits.
  function geometry(f, frame, W, H) {
    const g = ease(Math.min(1, Math.max(0, f.grow)));
    const hp = f.hp * g;
    const base = f.foot.clone().addScaledVector(Y, hp);
    const k = pxPerMetre(base, camera, H);
    let me = f.m;
    if (k) me = Math.min(Math.max(me, MIN_W / (BW * k)), MAX_S / k);
    const quads = [];
    const n = f.members.length;
    for (let j = 0; j < n; j++) {
      const b = base.clone().addScaledVector(frame.u, j * (BH + GAP) * me * g);
      const el = f.boards?.[n - 1 - j];
      if (grow && el && el === grow.el && grow.h) {
        // the grown board: its top edge stays put and the element (full height) hangs down from it, at least layout size
        const top = b.clone().addScaledVector(frame.u, BH * me * g);
        const kt = pxPerMetre(top, camera, H);
        const mg = kt ? Math.min(Math.max(me, 1 / kt), MAX_S / kt) : me;
        quads[n - 1 - j] = boardQuad(top.clone().addScaledVector(frame.u, -grow.h * mg), BW * mg, grow.h * mg, frame, camera, W, H);
      } else quads[n - 1 - j] = boardQuad(b, BW * me, BH * me * Math.max(0.05, g), frame, camera, W, H);
    }
    return { quads, me, base, hp, g };
  }

  function stackBox(foot, n, m, frame, W, H) {
    const f = { foot, members: Array(n).fill(0), grow: 1, hp: POLE_PX * m, m };
    const { quads } = geometry(f, frame, W, H);
    if (quads.some((q) => !q)) return null;
    const b = quads.map(quadBox).reduce((a, c) => ({ x0: Math.min(a.x0, c.x0), y0: Math.min(a.y0, c.y0), x1: Math.max(a.x1, c.x1), y1: Math.max(a.y1, c.y1) }));
    const p = toScreen(foot, camera, W, H);
    return p ? { x0: Math.min(b.x0, p.x - 4), y0: b.y0, x1: Math.max(b.x1, p.x + 4), y1: Math.max(b.y1, p.y + 4) } : null;
  }

  function makeFlag(members, peek = false, pin = false) {
    const f = { members, peek, pin, foot: null, goal: null, m: 1, mGoal: 1, hp: 1, grow: 0, growGoal: 0, delay: 0, boards: [], lines: [], dot: null, on: false, id: ++stamp };
    for (const i of members) {
      const r = rows[i], el = document.createElement('div');
      el.className = `fl-board${r.flag ? ' flag' : ''}${peek ? ' peek' : ''}${pin ? ' pin' : ''}`;
      el.dataset.i = i;
      el.innerHTML = boardHtml(r);
      layer.append(el);
      const line = document.createElementNS(SVG, 'line');
      line.classList.add('fl-line');
      if (r.flag) line.classList.add('flag');
      svg.append(line);
      f.boards.push(el);
      f.lines.push(line);
    }
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = `fl-dot${members.some((i) => rows[i].flag) ? ' flag' : ''}`;
    dot.textContent = members.length > 1 ? `${rows[members[0]].n}–${rows[members.at(-1)].n}` : rows[members[0]].n;
    dot.title = 'Go to this flag';
    dot.hidden = true;
    dot.onclick = () => flyTo(f);
    layer.append(dot);
    f.dot = dot;
    return f;
  }

  function dropFlag(f) {
    if (grow && f.boards.includes(grow.el)) {
      if (openI === grow.i) openI = null;
      grow = null;
    }
    f.boards.forEach((el) => el.remove());
    f.lines.forEach((l) => l.remove());
    f.dot.remove();
  }

  // Plant every event's flag from the current view: group crowded anchors on one pole, then try spots around each
  // group (biggest first) and keep the one that overlaps least with flags already placed, the head and the edges.
  function plant() {
    const [W, H] = size();
    camera.updateMatrixWorld();
    const frame = boardFrame(camera, tilt());
    const s = measure();
    const pts = stops.map((st) => ({ i: st.i, w: anchor(st.i), p: toScreen(anchor(st.i), camera, W, H) }));
    const ks = pts.map((a) => pxPerMetre(a.w, camera, H)).filter((k) => k > 0).sort((a, b) => a - b);
    const m = S0 / (ks[Math.floor(ks.length / 2)] || 1);
    const parent = pts.map((_, k) => k);
    const find = (k) => (parent[k] === k ? k : (parent[k] = find(parent[k])));
    for (let a = 0; a < pts.length; a++) {
      for (let b = a + 1; b < pts.length; b++) {
        const A = pts[a].p, B = pts[b].p;
        if (A && B && Math.hypot(A.x - B.x, A.y - B.y) < LINK) parent[find(a)] = find(b);
      }
    }
    const groups = new Map();
    pts.forEach((p, k) => {
      const g = find(k);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(p);
    });
    const chunks = [];
    for (const g of groups.values()) {
      g.sort((a, b) => a.i - b.i);
      const n = Math.ceil(g.length / PER_POLE), size = Math.ceil(g.length / n);
      for (let k = 0; k < g.length; k += size) chunks.push(g.slice(k, k + size));
    }
    const placed = [s.head, s.radar].filter(Boolean);
    const out = [];
    for (const g of chunks.sort((a, b) => b.length - a.length || a[0].i - b[0].i)) {
      const on = g.filter((p) => p.p);
      let best = null;
      if (on.length) {
        const cx = on.reduce((t, p) => t + p.p.x, 0) / on.length, cy = on.reduce((t, p) => t + p.p.y, 0) / on.length;
        const others = pts.filter((p) => p.p && !g.includes(p));
        for (const dx of [0, -0.55, 0.55, -1, 1, -1.5, 1.5, -2, 2]) {
          for (const dy of [0, 50, -40, 110, -100]) {
            const foot = onGround(cx + dx * BW * S0, cy + dy, W, H);
            if (!foot) continue;
            const box = stackBox(foot, g.length, m, frame, W, H);
            if (!box) continue;
            const hits = others.filter((p) => p.p.x > box.x0 && p.p.x < box.x1 && p.p.y > box.y0 && p.p.y < box.y1).length;
            const cost = 3 * placed.reduce((t, b) => t + area(box, b), 0) + 6 * outside(box, s) + 900 * hits + 900 * Math.hypot(dx, dy / 120);
            if (!best || cost < best.cost) best = { cost, foot, box };
          }
        }
      }
      if (!best) {
        const c = g.reduce((t, p) => t.add(p.w), new THREE.Vector3()).divideScalar(g.length).setY(0);
        best = { foot: c, box: null };
      }
      if (best.box) placed.push(best.box);
      out.push({ members: g.map((p) => p.i), foot: best.foot });
    }
    // reuse flags with the same first event so a replant glides instead of popping
    const old = new Map(flags.filter((f) => !f.peek && f.growGoal > 0).map((f) => [f.members[0], f]));
    const next = out.sort((a, b) => a.members[0] - b.members[0]).map((o, k) => {
      let f = old.get(o.members[0]);
      if (f && f.members.join() !== o.members.join()) f = null;
      if (f) old.delete(o.members[0]);
      else {
        f = makeFlag(o.members);
        f.foot = o.foot.clone();
        f.m = m;
        f.delay = k * 0.06;
      }
      f.goal = o.foot;
      f.mGoal = m;
      f.growGoal = 1;
      return f;
    });
    for (const f of old.values()) f.growGoal = 0;
    flags = [...next, ...flags.filter((f) => !next.includes(f))];
  }

  function flyTo(f) {
    const [, H] = size();
    const fpx = H / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const stackH = f.hp + f.members.length * (BH + GAP) * f.m;
    const centre = f.foot.clone().addScaledVector(Y, mapView.t > 0.5 ? 0 : f.hp + (stackH - f.hp) / 2);
    const dist = Math.max((fpx * f.m) / 1.15, (fpx * stackH) / (0.6 * H));
    fly(centre, dist);
  }

  // Edge dots: from the free area's centre toward the flag (camera space, so a flag behind still points the right way)
  function edgeDot(f, s, W, H) {
    const c = f.foot.clone().addScaledVector(Y, f.hp).applyMatrix4(camera.matrixWorldInverse);
    let dx = c.x, dy = -c.y;
    if (c.z < 0) {
      const p = toScreen(f.foot.clone().addScaledVector(Y, f.hp), camera, W, H);
      if (p) [dx, dy] = [p.x - (s.x0 + s.x1) / 2, p.y - (s.y0 + s.y1) / 2];
    }
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2, hw = (s.x1 - s.x0) / 2 - 14, hh = (s.y1 - s.y0) / 2 - 14;
    const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
    return { x: cx + dx * t, y: cy + dy * t };
  }

  function spreadDots(list, s) {
    for (let it = 0; it < 12; it++) {
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          const A = list[a].pos, B = list[b].pos, d = Math.hypot(A.x - B.x, A.y - B.y);
          if (d >= 34) continue;
          const ux = d ? (A.x - B.x) / d : 1, uy = d ? (A.y - B.y) / d : 0, push = (34 - d) / 2;
          A.x += ux * push;
          A.y += uy * push;
          B.x -= ux * push;
          B.y -= uy * push;
        }
      }
      for (const { pos } of list) {
        pos.x = Math.min(s.x1 - 14, Math.max(s.x0 + 14, pos.x));
        pos.y = Math.min(s.y1 - 14, Math.max(s.y0 + 14, pos.y));
      }
    }
  }

  function update(dt) {
    if (mode === 'map' && pendingSince && performance.now() - pendingSince > 250 && (settled() || performance.now() - pendingSince > 2200)) {
      pendingSince = 0;
      plant();
    }
    if (!flags.length) return;
    const [W, H] = size();
    const s = safe || measure();
    const frame = boardFrame(camera, tilt());
    const dots = [];
    let n = 0, tie = null, grown_box = null;
    if (grow && !grow.h) grow.h = grow.el.offsetHeight; // the grown element's full height, layout px
    const kk = Math.exp(-OMEGA * 0.6 * dt);
    for (const f of [...flags]) {
      if (f.delay > 0) f.delay -= dt;
      else f.grow += Math.sign(f.growGoal - f.grow) * Math.min(Math.abs(f.growGoal - f.grow), dt / RISE);
      if (f.growGoal === 0 && f.grow <= 0) {
        dropFlag(f);
        flags.splice(flags.indexOf(f), 1);
        continue;
      }
      f.foot.lerp(f.goal || f.foot, 1 - kk);
      f.m += (f.mGoal - f.m) * (1 - kk);
      f.hp = POLE_PX * f.m;
      const geo = geometry(f, frame, W, H);
      let shown = 0;
      const depth = -f.foot.clone().applyMatrix4(camera.matrixWorldInverse).z;
      f.boards.forEach((el, j) => {
        const grown = grow && el === grow.el && grow.h;
        const q = geo.quads[j], mat = q && quadMatrix(BW, grown ? grow.h : BH, q);
        const box = q && quadBox(q);
        const vis = mat && box.x1 > 0 && box.x0 < W && box.y1 > 0 && box.y0 < H;
        if (vis) {
          shown++;
          el.style.transform = mat;
          el.style.zIndex = String(grown ? 140000 : Math.max(1, 100000 - Math.round(depth)));
        }
        if (grown) grown_box = box;
        el.style.visibility = vis && geo.g > 0.02 ? '' : 'hidden';
        el.style.opacity = String(Math.min(1, geo.g * 1.6).toFixed(3));
        el.classList.toggle('sel', +el.dataset.i === openI);
        el.classList.toggle('hot', +el.dataset.i === hotI);
        if (+el.dataset.i === hotI) tie = vis && geo.g > 0.5 ? { q, i: hotI } : null;
      });
      const fp = toScreen(f.foot, camera, W, H);
      f.on = shown > 0;
      f.lines.forEach((line, j) => {
        const a = toScreen(anchor(f.members[j]), camera, W, H);
        const ok = a && fp && f.on && geo.g > 0.3;
        line.style.display = ok ? '' : 'none';
        if (!ok) return;
        const d = Math.hypot(fp.x - a.x, fp.y - a.y) || 1, off = Math.min(d, 9);
        line.setAttribute('x1', (a.x + ((fp.x - a.x) * off) / d).toFixed(1));
        line.setAttribute('y1', (a.y + ((fp.y - a.y) * off) / d).toFixed(1));
        line.setAttribute('x2', fp.x.toFixed(1));
        line.setAttribute('y2', fp.y.toFixed(1));
        line.style.opacity = Math.min(1, geo.g).toFixed(2);
        line.classList.toggle('hot', f.members[j] === hotI);
      });
      f.dot.classList.toggle('hot', f.members.includes(hotI));
      if (f.growGoal > 0 && !f.on && geo.g > 0.5) dots.push({ f, pos: edgeDot(f, s, W, H) });
      else f.dot.hidden = true;
      if (n < poles.instanceMatrix.count && geo.g > 0) {
        const rad = Math.max(0.15, 1.3 * geo.me);
        M.compose(f.foot, Q, new THREE.Vector3(rad, Math.max(0.01, geo.hp), rad));
        poles.setMatrixAt(n++, M);
      }
    }
    poles.count = n;
    poles.instanceMatrix.needsUpdate = true;
    spreadDots(dots, s);
    for (const { f, pos } of dots) {
      f.dot.hidden = false;
      f.dot.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
    }
    // the hovered event: a strong line from its road mark to its own board
    const a = tie && toScreen(anchor(tie.i), camera, W, H);
    hotLine.style.display = a ? '' : 'none';
    if (a) {
      const [bl, br] = [tie.q[3], tie.q[2]], t = Math.min(1, Math.max(0, ((a.x - bl.x) * (br.x - bl.x) + (a.y - bl.y) * (br.y - bl.y)) / ((br.x - bl.x) ** 2 + (br.y - bl.y) ** 2 || 1)));
      hotLine.setAttribute('x1', a.x.toFixed(1));
      hotLine.setAttribute('y1', a.y.toFixed(1));
      hotLine.setAttribute('x2', (bl.x + (br.x - bl.x) * t).toFixed(1));
      hotLine.setAttribute('y2', (bl.y + (br.y - bl.y) * t).toFixed(1));
    }
    animateGrow(dt, grown_box, s);
    // when the view comes to rest after a move, nudge any flag left hidden behind the folded head or the radar
    const key = camera.matrixWorld.elements.map((x) => x.toFixed(2)).join();
    if (key !== rest.key) Object.assign(rest, { key, still: 0, moved: true, tries: 0, again: 0 });
    else if (rest.moved && ++rest.still === 12) {
      rest.moved = false;
      unhide(frame, W, H);
    } else if (rest.again && performance.now() > rest.again) {
      rest.again = 0;
      unhide(frame, W, H);
    }
  }

  function unhide(frame, W, H) {
    const s = measure();
    let moved = false;
    if (mode !== 'map') return;
    for (const f of flags) {
      if (f.peek || f.growGoal === 0) continue;
      const qs = geometry(f, frame, W, H).quads.filter(Boolean);
      if (!qs.length) continue;
      const b = qs.map(quadBox).reduce((p, c) => ({ x0: Math.min(p.x0, c.x0), y0: Math.min(p.y0, c.y0), x1: Math.max(p.x1, c.x1), y1: Math.max(p.y1, c.y1) }));
      const cover = (o) => o && Math.min(o.x1, b.x1) > Math.max(o.x0, b.x0) && Math.min(o.y1, b.y1) > Math.max(o.y0, b.y0);
      // mostly under the head, or under the radar at all
      const hd = s.head && area(b, s.head) >= 0.25 * (b.x1 - b.x0) * (b.y1 - b.y0) ? s.head : cover(s.radar) ? s.radar : null;
      if (!hd) continue;
      // the shortest way out that stays on the free part of the screen: left, right or down
      const ways = [[-(b.x1 - hd.x0 + 14), 0], [hd.x1 - b.x0 + 14, 0], [0, hd.y1 - b.y0 + 14]]
        .filter(([dx]) => b.x0 + dx >= s.x0 && b.x1 + dx <= s.x1)
        .sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
      const [dx, dy] = ways[0] || [0, hd.y1 - b.y0 + 14];
      const fp = toScreen(f.foot, camera, W, H);
      const to = fp && onGround(fp.x + dx, fp.y + dy, W, H);
      if (to) {
        f.goal = to;
        moved = true;
      }
    }
    // the board moves a little less than its foot under perspective: look again once it has settled
    if (moved && rest.tries++ < 3) rest.again = performance.now() + 700;
  }

  // The grown flag unfolds (clip from the head line down) and folds back the same way; if it would run off the bottom,
  // the camera eases up once (onRoom) instead.
  function animateGrow(dt, box, s) {
    if (!grow) return;
    grow.g += ((grow.closing ? 0 : 1) - grow.g) * (1 - Math.exp(-OMEGA * dt));
    if (grow.closing && grow.g < 0.02) return collapse();
    const e = grow.g * grow.g * (3 - 2 * grow.g), body = grow.h - BH;
    grow.el.style.clipPath = `inset(0 0 ${((1 - e) * body).toFixed(1)}px 0)`;
    if (box && !grow.closing && !grow.roomed && grow.g > 0.3 && box.y1 > s.y1 - 6) {
      grow.roomed = true;
      onRoom?.(box.y1 - (s.y1 - 6) + 12);
    }
  }

  // back to a plain board at once
  function collapse() {
    if (!grow) return;
    grow.el.querySelector('.sp-body')?.remove();
    grow.el.classList.remove('grown');
    grow.el.style.clipPath = '';
    grow = null;
  }

  function boardOf(i) {
    for (const f of flags) {
      if (f.peek || f.growGoal === 0) continue;
      const j = f.members.indexOf(i);
      if (j >= 0) return f.boards[j];
    }
    return null;
  }

  // Grow event i's own board (null folds the grown one back); one element per event, nothing drawn beside it.
  function setOpen(i) {
    if (i == null) {
      if (grow) grow.closing = true;
      openI = null;
      return;
    }
    if (grow && grow.i === i && !grow.closing) return;
    collapse();
    const el = boardOf(i);
    openI = el ? i : null;
    if (!el) return;
    el.insertAdjacentHTML('beforeend', bodyHtml(rows[i]));
    el.classList.add('grown');
    el.style.clipPath = `inset(0 0 calc(100% - ${BH}px) 0)`;
    startClips(el);
    grow = { i, el, g: 0, h: 0, closing: false, roomed: false };
  }

  let settled = () => true;

  function spread() {
    if (mode === 'map') return;
    mode = 'map';
    for (const f of flags.filter((x) => x.peek || x.pin)) f.growGoal = 0;
    peekI = null;
    pendingSince = performance.now();
    measure();
  }

  // Always collects: flags sink and are removed whatever the view; nothing depends on where the cards are.
  function gather() {
    mode = 'list';
    pendingSince = 0;
    setOpen(null);
    flags.forEach((f, k) => {
      f.growGoal = 0;
      f.delay = Math.min(0.25, (flags.length - k) * 0.015);
    });
    for (const i of pins) raise(i, false, true);
  }

  // One event's flag standing at its own spot, sized for the view's distance (the camera may be flying there).
  function raise(i, peekFlag, pinFlag, dist = camera.position.distanceTo(stage.controls.target)) {
    const [, H] = size();
    const fpx = H / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const f = makeFlag([i], peekFlag, pinFlag);
    f.foot = anchor(i).setY(0);
    f.goal = f.foot;
    f.m = f.mGoal = (S0 * dist) / fpx;
    f.hp = POLE_PX * f.m;
    f.growGoal = 1;
    flags.push(f);
    measure();
  }

  function peek(i) {
    if (mode === 'map' || i === peekI) return;
    peekI = i;
    for (const f of flags.filter((x) => x.peek)) f.growGoal = 0;
    if (i == null || !byI.has(i) || pins.has(i)) return;
    raise(i, true, false);
  }

  // Pin (or, pinned already, lower) an event's flag; returns whether it is now up. `dist`: the camera distance the
  // flag is sized for, when the camera is about to move.
  function pin(i, on = !pins.has(i), dist) {
    if (!byI.has(i)) return false;
    if (on === pins.has(i)) return on;
    for (const f of flags.filter((x) => (x.pin || x.peek) && x.members[0] === i)) f.growGoal = 0;
    if (on) {
      pins.add(i);
      if (mode !== 'map') raise(i, false, true, dist);
    } else {
      pins.delete(i);
      if (openI === i && mode !== 'map') setOpen(null);
    }
    peekI = null;
    return on;
  }

  layer.addEventListener('click', (e) => {
    const el = e.target.closest('.fl-board');
    if (!el) return;
    const i = +el.dataset.i;
    if (e.target.closest('.sp-detail')) return onDetail?.(i);
    if (!e.target.closest('.fl-x')) return;
    if (mode !== 'map' && pins.has(i)) {
      // main view: the ✕ takes the whole flag down, grown or not
      if (grow?.i === i) collapse();
      openI = openI === i ? null : openI;
      pin(i, false);
      onUnpin?.(i);
    } else if (grow?.i === i) setOpen(null); // spread: the ✕ folds a grown flag back
  });
  // Boards cover much of the view, so a drag that starts on a board's head line still orbits or pans: the press goes on
  // to the canvas (the camera controls capture the pointer from there) and only a press that barely moves acts: it
  // grows a small board, or folds a grown one. Presses in a grown board's body (video, Detail) and on ✕ stay with them.
  let press = null;
  layer.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.fl-board');
    if (!el || el.classList.contains('peek') || e.target.closest('.fl-x, .sp-body')) return;
    press = { i: +el.dataset.i, x: e.clientX, y: e.clientY, pin: el.classList.contains('pin') };
    stage.canvas.dispatchEvent(Object.assign(new PointerEvent('pointerdown', e), { fromBoard: true }));
  });
  window.addEventListener('pointerup', (e) => {
    if (!press) return;
    const { i, x, y, pin: pinned } = press;
    press = null;
    if (Math.hypot(e.clientX - x, e.clientY - y) > 5 || (mode !== 'map' && !pinned)) return;
    if (i === openI) return setOpen(null);
    setOpen(i);
    onOpen(i);
  });
  function clear() {
    flags.forEach(dropFlag);
    flags = [];
    poles.count = 0;
    setOpen(null);
    mode = 'list';
    pendingSince = 0;
    peekI = null;
    pins.clear();
  }

  return {
    spread,
    gather,
    peek,
    update,
    measure,
    frameRect,
    clear,
    setOpen,
    // re-plant from the current view (after a 2D / 3D switch or a resize)
    replant() {
      if (mode === 'map' && !pendingSince) plant();
    },
    set settled(fn) {
      settled = fn;
    },
    get mode() {
      return mode;
    },
    get openI() {
      return openI;
    },
    // the event under the pointer (a board or its road mark): lights both and ties them
    setHot(i) {
      hotI = i;
    },
    get hotI() {
      return hotI;
    },
    pin,
    get pins() {
      return pins;
    },
    get count() {
      return flags.length;
    },
  };
}
