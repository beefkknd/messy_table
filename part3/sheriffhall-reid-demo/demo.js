'use strict';
// Demo viewer: the shot video with the reviewed tracks' boxes, and the same tracks on the junction map,
// both following the video's clock. Reads the frozen snapshot only; nothing is written anywhere.
(() => {
const SNAP = 'data/final-review-2026-11-22/', ROADS = 'data/road_graph.json', OWNED = 'demo-places.json', DEFAULT_SHOT = '0377';
const RING_CENTRE = [5, 12.5], RING_W = 170, RING_H = 135, RING_MIN_W = 140;   // the roundabout, in map units
const CLIP_W = 960, LANE_MIN = 4, LANE_MAX = 22, LANE_LABELLED = 11, STALE_MS = 250, FOLLOW_MS = 30;
const SMALL = { length: 4.5, width: 2 }, SLOP_PX = 4;   // SLOP_PX: how far a press may wander and still be a click
const NO_PLACES = { saved: new Map(), pending: new Map(), busy: false, note: '' };
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const video = $('video'), overlay = $('overlay'), map = $('map'), lanes = $('lanes');

let manifest = null, roads = null, owned = {}, S = null, places = NO_PLACES, drag = null, dragged = false, loadSeq = 0, unitsPerPx = 1, presentedAt = 0, scrubbing = false;
let state = { shot: null, frame: 0, hover: null, pin: null, all: false, full: true, raw: false, whole: false, rate: 1 };
const active = () => state.hover ?? state.pin;

async function getJSON(path) {
  const res = await fetch(path).catch(() => null);
  if (!res) throw new Error(`Could not load ${path}: no answer from the server.`);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status}).`);
  return res.json().catch(() => { throw new Error(`${path} is not readable JSON.`); });
}
function say(text) { $('message').textContent = text; $('message').hidden = !text; }

// Text read off the vehicle is shown; anything shaped like a number plate is left out, and the plate field is never shown.
function shownText(v) {
  const flat = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const plates = String(v.plate || '').split('/').map(flat).filter(Boolean);
  const plateLike = s => /^[A-Z0-9]{2,4}\s?[A-Z0-9]{2,3}$/i.test(s) && /\d/.test(s) && /[A-Z]/i.test(s);
  const isPlate = s => plateLike(s) || (flat(s).length >= 4 && plates.some(p => p.includes(flat(s)) || flat(s).includes(p)));
  return String(v.text || '').split(',').map(s => s.trim()).filter(s => s && !isPlate(s)).join(', ');
}

function laneOf(vehicles) {   // bars packed into as few rows as their overlaps allow
  const ends = [], lane = new Map();
  for (const v of [...vehicles].sort((a, b) => a.first_frame - b.first_frame || a.id - b.id)) {
    const free = ends.findIndex(e => e + 2 < v.first_frame), row = free < 0 ? ends.length : free;
    ends[row] = v.last_frame;
    lane.set(v.id, row);
  }
  return { lane, rows: ends.length };
}

const points = p => (p ? Array.from(p.x, (x, i) => `${x.toFixed(2)},${p.y[i].toFixed(2)}`) : null);

function shape(key, info, list, mapData) {
  const rawById = new Map(mapData.vehicles.map(v => [v.id, v]));
  const vehicles = [...list.vehicles].sort((a, b) => a.id - b.id), { lane, rows } = laneOf(vehicles);
  const built = vehicles.map((v, i) => {
    const t = DEMO.paths.build(v, rawById);
    return { ...t, cls: v.class, colour: `hsl(${Math.round((i * 137.508 + 12) % 360)} 86% 44%)`, lane: lane.get(v.id),
      size: mapData.footprints[t.footprint || mapData.class_footprint[v.class]] || SMALL,
      merged: Array.isArray(v.merged_from) ? v.merged_from : [], text: shownText(v) };
  });
  const forced = owned[key] && Array.isArray(owned[key].far_side) ? owned[key].far_side : [];
  const auto = (roads ? DEMO.flow.apply(built, roads, mapData.camera.xy, forced) : built).map(t => ({ ...t, keys: [], line: { smooth: points(t.smooth), raw: points(t.raw) } }));
  const [vx, vy, vw, vh] = mapData.view_box;
  return { key, fps: list.fps, first: list.first_frame, n: list.last_frame - list.first_frame + 1, auto, tracks: auto, rows, byId: new Map(auto.map(t => [t.id, t])),
    camera: mapData.camera, viewBox: mapData.view_box, bounds: mapData.label_bounds || [vx, vy, vx + vw, vy + vh], road: mapData.road_svg, round: info.source_working_round,
    caption: `${info.final_tracks} vehicles after review (${info.original_tracks} before)${roads ? '' : ' · road graph not loaded: no far-side placing'}` };
}

// The tracks as drawn. The owner's own points come first, then his far-side list, then the automatic rule (both already in `auto`).
function retrack() {
  const keys = DEMO.places.byTrack(places.saved, places.pending, new Map(S.auto.map(t => [t.id, t])));
  const tracks = S.auto.map(t => {
    const mine = keys.get(t.id);
    if (!mine) return t;
    const moved = DEMO.flow.keyed(t, mine, S.camera.xy, roads);
    return { ...moved, keys: mine, line: { smooth: points(moved.smooth), raw: t.line.raw } };
  });
  S = { ...S, tracks, byId: new Map(tracks.map(t => [t.id, t])) };
  drawBars();
}
function drawBars() {
  const pct = f => (f - S.first) / S.n * 100;
  $('bars').innerHTML = S.tracks.map(t => `<div class="bar" data-id="${t.id}" style="left:${pct(t.first)}%;width:${t.n / S.n * 100}%;--lane:${t.lane};background:${t.colour}"><span>${t.id}</span></div>` +
    t.keys.map(k => `<i class="key${k.unsaved ? ' unsaved' : ''}" data-id="${t.id}" data-keyframe="${k.frame}" style="left:${pct(k.frame + 0.5)}%;--lane:${t.lane}" title="your place${k.unsaved ? ' (unsaved)' : ''}: click to go to it"></i>`).join('')).join('');
}

async function openShot(key) {
  const seq = ++loadSeq, info = manifest.shots[key];
  video.pause();
  S = null;
  state = { ...state, shot: key, frame: 0, hover: null, pin: null };
  places = NO_PLACES;
  for (const b of $('shots').children) b.setAttribute('aria-pressed', String(b.dataset.shot === key));
  $('caption').textContent = '';
  for (const el of [overlay, $('mapStatic'), $('mapLive'), $('bars'), $('info'), $('clock')]) el.innerHTML = '';
  say('Loading…');
  try {
    const [list, mapData] = await Promise.all([getJSON(SNAP + info.final_list), getJSON(`${SNAP}data/shot-${key}/reid/map.json`)]);
    if (seq !== loadSeq) return;
    if (!Array.isArray(list.vehicles) || !Array.isArray(mapData.vehicles) || !(list.fps > 0) || !mapData.camera || !mapData.view_box) throw new Error(`The data for shot ${key} is not in the expected form.`);
    S = shape(key, info, list, mapData);
  } catch (e) {
    if (seq === loadSeq) say(e.message);
    return;
  }
  say('');
  $('caption').textContent = S.caption;
  const [x, y, w, h] = S.viewBox, [cx, cy] = S.camera.xy, road = $('road'), grad = $('coneFill');
  for (const [k, v] of Object.entries({ href: S.road, x, y, width: w, height: h })) road.setAttribute(k, v);
  for (const [k, v] of Object.entries({ cx, cy, r: 170 })) grad.setAttribute(k, v);
  drawBars();
  video.src = SNAP + info.clip;
  video.load();
  redraw();
  // His saved places for this round bend the tracks they belong to. A read only: nothing is written until Save.
  DEMO.places.load(key, S.round).then(saved => { if (seq !== loadSeq) return; places = { ...places, saved }; retrack(); redraw(); })
    .catch(e => { if (seq === loadSeq) { places = { ...places, note: `Saved places could not be read: ${e.message}.` }; placeBar(); } });
}

function layout() {   // the map takes all the room it can without showing past the edge of the road drawing
  const panel = $('mapPanel'), pw = panel.clientWidth, ph = panel.clientHeight;
  if (!pw || !ph) return;
  const [bx, by, bw, bh] = S.viewBox, a = pw / ph;
  let w = bw, h = bh;
  if (!state.whole) {
    w = Math.max(RING_W, RING_H * a); h = w / a;
    if (h > bh) { h = bh; w = Math.max(RING_MIN_W, h * a); }
    w = Math.min(w, bw);
  }
  const x = clamp(RING_CENTRE[0] - w / 2, bx, bx + bw - w), y = clamp(RING_CENTRE[1] - h / 2, by, by + bh - h), scale = Math.min(pw / w, ph / h);
  map.setAttribute('viewBox', [x, y, w, h].map(v => +v.toFixed(3)).join(' '));
  $('mapBox').style.width = `${Math.floor(w * scale)}px`;
  $('mapBox').style.height = `${Math.floor(h * scale)}px`;
  unitsPerPx = 1 / scale;
  const laneH = clamp(Math.floor((lanes.clientHeight - 8) / S.rows), LANE_MIN, LANE_MAX);
  lanes.style.setProperty('--lane-h', `${laneH}px`);
  lanes.classList.toggle('roomy', laneH >= LANE_LABELLED);
}

function infoLine(abs) {
  const t = S.byId.get(active());
  if (!t) {
    const on = S.tracks.filter(x => abs >= x.first && abs <= x.last).length;
    return `<span class="quiet">${on} on screen · point at a box, a footprint or a bar</span>`;
  }
  const sec = f => ((f - S.first) / S.fps).toFixed(1);
  return [`<b style="color:${t.colour}">#${t.id}</b> ${esc(t.cls)}`, `${sec(t.first)}–${sec(t.last)} s`,
    t.merged.length > 1 ? `merged from ${t.merged.map(m => `#${esc(m)}`).join(' + ')}` : '', t.placed ? '' : 'no map position', t.far ? `placed on the far side (${t.far.by === 'owner' ? 'owner' : 'was driving against traffic'})` : '', t.forced ? 'far side asked (owner): nothing farther on its line of sight' : '',
    t.byHand ? `placed by hand (${t.byHand} point${t.byHand === 1 ? '' : 's'})` : '',
    t.text ? `<span class="quiet">“${esc(t.text)}”</span>` : ''].filter(Boolean).join(' · ');
}

function placeBar() {
  const n = places.pending.size, t = S && S.byId.get(active()), here = t && t.keys.find(k => k.frame === S.first + state.frame);
  $('placeSave').hidden = !n;
  $('placeDiscard').hidden = !n;
  $('placeSave').textContent = `Save ${n}`;
  $('placeSave').disabled = places.busy;
  $('placeRemove').hidden = !here;
  if (here) { $('placeRemove').textContent = `Remove #${t.id}'s place here`; $('placeRemove').dataset.key = here.key; }
  $('placeNote').textContent = places.note;
  $('placeBar').hidden = !n && !here && !places.note;
}
function drawFrame() {
  if (!S) return;
  const abs = S.first + state.frame, which = state.raw ? 'raw' : 'smooth', id = active() ?? null;
  overlay.innerHTML = DEMO.draw.boxes({ tracks: S.tracks, abs, active: id, k: CLIP_W / (overlay.clientWidth || CLIP_W) });
  $('mapLive').innerHTML = DEMO.draw.mapLive({ tracks: S.tracks, camera: S.camera, abs, active: id, which, full: state.full && !state.all, k: unitsPerPx });
  $('head').style.left = `${(state.frame + 0.5) / S.n * 100}%`;
  $('clock').textContent = `${(state.frame / S.fps).toFixed(1)} / ${((S.n - 1) / S.fps).toFixed(1)} s · frame ${state.frame}`;
  $('info').innerHTML = infoLine(abs);
  $('info').title = $('info').textContent;
  document.body.dataset.frame = state.frame;
  placeBar();
}
function redraw() {   // after anything but the frame changed
  if (!S) return;
  layout();
  const id = active() ?? null;
  $('mapStatic').innerHTML = DEMO.draw.mapStatic({ tracks: S.tracks, active: id, which: state.raw ? 'raw' : 'smooth', all: state.all, k: unitsPerPx });
  lanes.classList.toggle('picked', id != null);
  for (const bar of $('bars').querySelectorAll('.bar')) bar.classList.toggle('hot', +bar.dataset.id === id);
  for (const b of $('speed').children) b.setAttribute('aria-pressed', String(+b.dataset.rate === state.rate));
  drawFrame();
}

// One clock: the frame the video is presenting. The map and boxes are drawn for that frame and no other.
function show(frame) {
  if (!S) return;
  const f = clamp(frame, 0, S.n - 1);
  if (f === state.frame) return;
  state = { ...state, frame: f };
  drawFrame();
}
const frameNow = () => Math.floor(video.currentTime * S.fps + 1e-3);
function seek(frame) {
  if (!S) return;
  const f = clamp(Math.round(frame), 0, S.n - 1);
  video.currentTime = (f + 0.5) / S.fps;   // the middle of the frame, so rounding cannot land on its neighbour
  show(f);
}
function watchFrames() {
  if (video.requestVideoFrameCallback) {
    // Playing: the frame just presented. Paused: the frame asked for, since a callback can arrive late with an older frame.
    const tick = (now, meta) => { presentedAt = performance.now(); if (S) show(video.paused ? frameNow() : Math.round(meta.mediaTime * S.fps)); video.requestVideoFrameCallback(tick); };
    video.requestVideoFrameCallback(tick);
  }
  // When no frame callback has come lately (no support, or a window that is not being painted), follow the video's own time.
  const follow = () => { if (S && (video.paused || performance.now() - presentedAt > STALE_MS)) show(frameNow()); };
  for (const type of ['seeked', 'timeupdate']) video.addEventListener(type, follow);
  setInterval(() => { if (!video.paused) follow(); }, FOLLOW_MS);
}
function togglePlay() {
  if (!S) return;
  if (video.paused) video.play().catch(e => say(`The video could not play: ${e.message}`));
  else video.pause();
}

function pointedId(e) { const el = e.target.closest('[data-id]'); return el ? +el.dataset.id : null; }
function hover(id) { if (id !== state.hover) { state = { ...state, hover: id }; redraw(); } }
function jump(id, abs) { video.pause(); state = { ...state, pin: id }; seek(abs - S.first); redraw(); }
function changePlaces(next) { places = { ...places, ...next }; retrack(); redraw(); }

// A drop is a point for one track at one frame; the whole track follows it (see DEMO.flow.keyed). Nothing is saved here.
function dropAt(d, e) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM().inverse()), [x0, y0, x1, y1] = S.bounds;
  const outside = p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1, xy = [clamp(p.x, x0, x1), clamp(p.y, y0, y1)].map(v => Math.round(v * 100) / 100);
  changePlaces({ pending: DEMO.places.dropped(places.pending, d.id, d.abs, xy), note: outside ? 'That is outside the map: the place is kept at its edge.' : '' });
}
async function savePlaces() {
  if (!S || places.busy || !places.pending.size) return;
  const shot = S.key, headingOf = key => { const [, id, frame] = key.split(':').map(Number), t = S.byId.get(id); return (Math.round(t.smooth.h[frame - t.first] * 10) / 10) % 360; };
  places = { ...places, busy: true, note: 'Saving…' };
  placeBar();
  const r = await DEMO.places.save(shot, S.round, places.saved, places.pending, headingOf);
  if (!S || S.key !== shot) return;
  changePlaces({ saved: r.saved, pending: r.pending, busy: false,
    note: r.error ? `Saved ${r.done} of ${r.total}; the rest are still unsaved. The server said: ${r.error}` : `Saved ${r.done} of ${r.total}.` });
}
function listenPlaces() {
  map.addEventListener('pointerdown', e => {
    const g = e.target.closest('g[data-x]');
    dragged = false;
    if (!g || !S || e.button || places.busy || DEMO.places.readOnly) return;
    video.pause();
    drag = { id: +g.dataset.id, abs: S.first + state.frame, x: e.clientX, y: e.clientY, moved: false };
    try { map.setPointerCapture(e.pointerId); } catch (err) { /* a pointer that has already ended cannot be captured; the drag still works over the map */ }
  });
  map.addEventListener('pointermove', e => {
    if (!drag || (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < SLOP_PX)) return;
    if (!drag.moved) { drag = { ...drag, moved: true }; state = { ...state, pin: drag.id, hover: null }; seek(drag.abs - S.first); }
    dropAt(drag, e);
  });
  for (const type of ['pointerup', 'pointercancel']) map.addEventListener(type, () => { dragged = !!(drag && drag.moved); drag = null; });
  $('placeSave').addEventListener('click', savePlaces);
  $('placeDiscard').addEventListener('click', () => changePlaces({ pending: new Map(), note: 'Unsaved places discarded.' }));
  $('placeRemove').addEventListener('click', e => { const key = e.target.dataset.key; changePlaces({ pending: DEMO.places.removed(places.saved, places.pending, key), note: places.saved.has(key) ? 'Marked for removal: Save takes it out of the answers.' : '' }); });
}
function listen() {
  for (const el of [overlay, map, $('bars')]) {
    el.addEventListener('pointermove', e => { if (!drag) hover(pointedId(e)); });
    el.addEventListener('pointerleave', () => { if (!drag) hover(null); });
  }
  for (const el of [overlay, map]) el.addEventListener('click', e => {
    if (dragged) { dragged = false; return; }
    const mark = e.target.closest('[data-keyframe]'), id = pointedId(e);
    if (mark) jump(id, +mark.dataset.keyframe);
    else { state = { ...state, pin: id === state.pin ? null : id }; redraw(); }
  });
  const scrubTo = e => { const r = lanes.getBoundingClientRect(); if (S) seek(Math.floor((e.clientX - r.left) / r.width * S.n)); };
  lanes.addEventListener('pointerdown', e => {
    const mark = e.target.closest('.key');
    if (mark) { jump(+mark.dataset.id, +mark.dataset.keyframe); return; }
    scrubbing = true; try { lanes.setPointerCapture(e.pointerId); } catch (err) { /* a pointer that has already ended cannot be captured; the drag still works inside the bar */ } scrubTo(e);
  });
  lanes.addEventListener('pointermove', e => { if (scrubbing) scrubTo(e); });
  for (const type of ['pointerup', 'pointercancel']) lanes.addEventListener(type, () => { scrubbing = false; });
  $('play').addEventListener('click', togglePlay);
  for (const type of ['play', 'pause', 'ended']) video.addEventListener(type, () => { $('play').textContent = video.paused ? 'Play' : 'Pause'; });
  video.addEventListener('loadedmetadata', () => { video.playbackRate = state.rate; });
  video.addEventListener('error', () => { if (video.getAttribute('src')) say(`Could not load ${video.getAttribute('src')}.`); });
  $('speed').addEventListener('click', e => { const rate = +e.target.dataset.rate; if (rate) { state = { ...state, rate }; video.playbackRate = rate; redraw(); } });
  $('loop').addEventListener('change', e => { video.loop = e.target.checked; });
  $('toggles').addEventListener('change', e => { const key = e.target.dataset.key; if (key) { state = { ...state, [key]: e.target.checked }; redraw(); } });
  $('shots').addEventListener('click', e => {
    const key = e.target.dataset.shot;
    if (!key || key === state.shot) return;
    if (places.pending.size) { places = { ...places, note: 'Save or discard your places before changing shot.' }; placeBar(); return; }
    openShot(key);
  });
  document.addEventListener('keydown', e => {
    if (e.key === ' ' && e.target instanceof Element && e.target.closest('button, input')) return;   // space on a control presses that control
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); video.pause(); seek(state.frame + (e.key === 'ArrowLeft' ? -1 : 1)); }
    else if (e.key === 'Escape') { state = { ...state, pin: null }; redraw(); }
  });
  window.addEventListener('resize', redraw);
  if (window.ResizeObserver) new ResizeObserver(() => redraw()).observe($('mapPanel'));
}

async function boot() {
  video.loop = $('loop').checked;
  listen();
  listenPlaces();
  watchFrames();
  try {
    manifest = await getJSON(`${SNAP}manifest.json`);
    if (!manifest.shots || !manifest.shots[DEFAULT_SHOT]) throw new Error('The snapshot manifest does not list the shots.');
  } catch (e) { say(e.message); return; }
  roads = await getJSON(ROADS).then(g => (Array.isArray(g.segments) ? DEMO.flow.index(g) : null)).catch(() => null);   // without it the tracks stay where the estimate put them
  owned = await getJSON(OWNED).catch(() => ({}));   // the owner's far-side list; optional
  $('shots').innerHTML = Object.keys(manifest.shots).sort().map(k => `<button type="button" data-shot="${esc(k)}">Shot ${esc(k)}</button>`).join('');
  openShot(DEFAULT_SHOT);
}
DEMO.peek = () => ({ state, shot: S, places, unitsPerPx });   // for checks from the console
boot();
})();
