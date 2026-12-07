// Vehicle journal mock: renders one sample journal as a report page and as the app's side panel.
import { journal, subject, events, cameras, SOURCES, findings, RECORDED_BY, TOOL_NOTE } from './sample-journal.js';
import { rows, totals, fmtDur, words, timelineCsv, sha256 } from './model.js';
import { createMap } from './map.js';
import { renderPanel } from './panel.js';
import { createInspection } from './inspect.js';
import { createDriver } from './driver.js';
import { footageReady, closeUp, closeUpNote, subjectFields, hasShots, clipHtml, startClips } from './footage.js';
import { disclaimerHtml, wireDisclaimers } from './disclaimer.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const img = (still, kind) => (kind === 'crop' ? closeUp(still) : `journal/img/${still}-${kind}.jpg`);
const conf = (c) => (c == null ? '' : c.toFixed(2));
const state = { sel: null, exportedAt: null, hash: null };
let map = null, inspection = null;

function srcTag(src, c) {
  const s = SOURCES[src];
  return `<span class="j-src j-src-${src}" title="${esc(s.label)}">${esc(s.code)}${c != null ? `<b>${conf(c)}</b>` : ''}</span>`;
}

function renderHead() {
  $('#head').innerHTML = `
    <div class="j-titleblock">
      <p class="j-kicker">Port of entry · vehicle report</p>
      <h1>Vehicle journal</h1>
      <p class="j-id"><span>${esc(journal.id)}</span><span class="j-sample">Sample data</span></p>
    </div>
    <dl class="j-meta">
      <div><dt>Port</dt><dd>${esc(journal.port)}<small>${esc(journal.place)}</small></dd></div>
      <div><dt>Direction</dt><dd>${esc(journal.direction)}</dd></div>
      <div><dt>Date</dt><dd class="mono">${esc(journal.date)}<small>${esc(journal.weekday)}</small></dd></div>
      <div><dt>Time zone</dt><dd class="mono">${esc(journal.tz)}<small>${esc(journal.tzNote)}</small></dd></div>
      <div><dt>Generated</dt><dd class="mono">${esc(journal.generatedAt)}<small>${esc(journal.generatedBy)}</small></dd></div>
      <div class="j-ref"><dt><label for="ref">Reference / case no.</label></dt><dd><input id="ref" placeholder="Add a reference" autocomplete="off" spellcheck="false"><span class="j-ref-print" id="ref-print"></span></dd></div>
    </dl>`;
  const ref = $('#ref'), out = $('#ref-print');
  const sync = () => (out.textContent = ref.value.trim() || ' ');
  ref.addEventListener('input', sync);
  sync();
}

function renderSubject() {
  const fig = (f) => `<figure class="j-shot"><img src="${img(f.still, 'crop')}" alt="${esc(f.caption)}"><figcaption>${esc(f.caption)}<span>${closeUpNote()}</span></figcaption></figure>`;
  const field = (f) => {
    let extra = '';
    if (f.k === 'Driver') extra = '<a class="j-link d-jump" href="#driver">Driver card (illustration)</a>';
    return `<div class="j-field${f.big ? ' big' : ''}${f.src === 'none' ? ' none' : ''}"><dt>${esc(f.k)}</dt><dd><b>${esc(f.v)}</b>${f.sub ? `<small>${esc(f.sub)}</small>` : ''}${extra}</dd>${srcTag(f.src, f.conf)}</div>`;
  };
  $('#subject').innerHTML = `
    <h2 id="h-subject">Subject</h2>
    <div class="j-subject">
      <div class="j-shots">${fig(subject.front)}${fig(subject.rear)}</div>
      <dl class="j-fields">${subjectFields().map(field).join('')}</dl>
    </div>
    <p class="j-legend">How we know each field: ${Object.entries(SOURCES).map(([k, s]) => `${srcTag(k)} ${esc(s.label.toLowerCase())}`).join(' · ')}. Number = read confidence, 0 to 1.</p>`;
}

function renderTotals() {
  const t = totals;
  const tile = (k, v, sub = '', cls = '') => `<div class="j-tile ${cls}"><dt>${k}</dt><dd>${v}${sub ? `<small>${sub}</small>` : ''}</dd></div>`;
  const seg = (z) => {
    const unseen = z.unseen ? `<i class="j-unseen" style="width:${(z.unseen / z.sec) * 100}%" title="Not observed ${fmtDur(z.unseen)}"></i>` : '';
    return `<div class="j-zseg z-${z.id}" style="flex:${z.sec} 1 0"><span class="j-zbar">${unseen}</span><b>${z.name}</b><em>${fmtDur(z.sec)}</em></div>`;
  };
  $('#totals').innerHTML = `
    <h2 id="h-totals">Visit totals</h2>
    <dl class="j-tiles">
      ${tile('Arrival', `<span class="mono">${t.arrival}</span>`, 'first sighting')}
      ${tile('Departure', `<span class="mono">${t.departure}</span>`, 'last sighting')}
      ${tile('Time on site', `<span class="mono">${fmtDur(t.sec)}</span>`, words(t.sec))}
      ${tile('Stops', t.stops, 'queue, booth 8, bay A')}
      ${tile('Needs review', t.exceptions, 'events flagged', t.exceptions ? 'warn' : '')}
      ${tile('Not observed', `<span class="mono">${fmtDur(t.unseen)}</span>`, `${t.gaps} gap between cameras`)}
    </dl>
    <div class="j-zones" aria-label="Time per zone">${t.zones.map(seg).join('')}</div>
    <p class="j-legend"><i class="j-unseen-key"></i> part of the zone time not observed by any camera</p>`;
}

function renderTimeline() {
  const tr = (r, i) => {
    if (r.gap) {
      return `<tr class="j-gap" data-i="${i}"><td></td><td class="mono">${r.t}<small>to ${r.until}</small></td><td>${esc(r.where)}</td>
        <td colspan="2"><b>Not observed</b> <span class="mono">${fmtDur(r.dur)}</span></td><td>—</td><td class="j-thumb"></td><td>—</td><td>${esc(r.note)}</td></tr>`;
    }
    return `<tr data-i="${i}" class="${r.flag ? 'j-flag' : ''}" tabindex="0">
      <td class="j-n"><span>${r.n}</span></td>
      <td class="mono">${r.t}${r.until ? `<small>to ${r.until}</small>` : ''}</td>
      <td>${esc(r.where)}</td>
      <td class="j-ev">${esc(r.event)}${r.flag ? ' <span class="j-review">Needs review</span>' : ''}</td>
      <td class="mono">${r.dur != null ? fmtDur(r.dur) : ''}</td>
      <td class="mono">${r.cam || '—'}</td>
      <td class="j-thumb">${r.still ? `<img src="${img(r.still, 'crop')}" alt="" loading="lazy">` : '<span class="j-oprthumb">OPR</span>'}</td>
      <td class="j-srccell">${r.opr ? srcTag('opr') : `${esc(r.src)}<b class="mono">${conf(r.conf)}</b>`}</td>
      <td class="j-note">${esc(r.flag || r.note || '')}${r.inspect ? ' <a class="j-link" href="#inspection" data-open-inspect>Open inspection view</a>' : ''}</td>
    </tr>`;
  };
  $('#timeline').innerHTML = `
    <h2 id="h-timeline">Event timeline <small>${rows.filter((r) => !r.gap).length} events · times ${esc(journal.tz)}</small></h2>
    <div class="j-tablewrap"><table class="j-table">
      <colgroup><col class="c-n"><col class="c-t"><col class="c-w"><col class="c-e"><col class="c-d"><col class="c-c"><col class="c-i"><col class="c-s"><col class="c-o"></colgroup>
      <thead><tr><th>#</th><th>Time</th><th>Zone · lane</th><th>Event</th><th>Duration</th><th>Camera</th><th class="j-thumb">Image</th><th>Source · conf.</th><th>Note</th></tr></thead>
      <tbody>${rows.map(tr).join('')}</tbody>
    </table></div>
    <p class="j-legend">Select a row to find it on the map. Events describe what cameras saw: movement and position, not decisions.</p>`;
  const body = $('#timeline tbody');
  body.addEventListener('click', (e) => {
    const t = e.target.closest('tr[data-i]');
    if (e.target.closest('[data-open-inspect]')) return;
    if (t && !t.classList.contains('j-gap')) select(+t.dataset.i, 'table');
  });
  body.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest('tr[data-i]');
    if (t) {
      e.preventDefault();
      select(+t.dataset.i, 'table');
    }
  });
  body.addEventListener('pointerover', (e) => map?.hover(+e.target.closest('tr[data-i]')?.dataset.i));
  body.addEventListener('pointerleave', () => map?.hover(null));
}

function renderSightings(meta) {
  const card = (c) => {
    const i = rows.findIndex((r) => r.still === c.best), r = rows[i], b = meta[c.best].box;
    return `<article class="j-card" data-i="${i}" tabindex="0">
      <div class="j-wide"><img src="${img(c.best, 'wide')}" alt="${esc(c.name)} at ${r.t}" loading="lazy">
        <i class="j-box" style="left:${b[0] * 100}%;top:${b[1] * 100}%;width:${(b[2] - b[0]) * 100}%;height:${(b[3] - b[1]) * 100}%"></i>
        <span class="j-simtag">Simulated camera view</span></div>
      <div class="j-cardfoot"><img class="j-crop" src="${img(c.best, 'crop')}" alt="" loading="lazy">
        <div><b class="mono">${c.id}</b><span>${esc(c.name)}</span><span class="mono">${r.t}</span>
        <span class="j-match">Match <b class="mono">${c.match.toFixed(2)}</b>${c.matchNote ? ` · ${c.matchNote}` : ''}</span></div></div>
    </article>`;
  };
  const gap = rows.find((r) => r.gap);
  const parts = [];
  for (const c of cameras) {
    if (c.id === 'CAM-08') parts.push(`<div class="j-gapcard"><b>Not observed</b><span class="mono">${gap.t} to ${gap.until}</span><span>${fmtDur(gap.dur)} · ${esc(gap.note)}</span></div>`);
    parts.push(card(c));
  }
  $('#sightings').innerHTML = `
    <h2 id="h-sightings">Sightings <small>${cameras.length} cameras, in time order · box = this vehicle · match = confidence it is the same vehicle</small></h2>
    <div class="j-strip">${parts.join('')}</div>`;
  $('#sightings').addEventListener('click', (e) => {
    const c = e.target.closest('.j-card');
    if (c) select(+c.dataset.i, 'card');
  });
}

function renderExceptions() {
  const flagged = rows.map((r, i) => ({ r, i })).filter((x) => x.r.flag);
  $('#exceptions').innerHTML = `
    <h2 id="h-exceptions">Exceptions and flags <small>${flagged.length} need review</small></h2>
    <ul class="j-exc">${flagged.map(({ r, i }) => `<li data-i="${i}" tabindex="0"><span class="j-review">Needs review</span>
      <span class="mono">#${r.n} · ${r.t}</span><b>${esc(r.event)}</b><span>${esc(r.flag)}</span></li>`).join('')}</ul>
    <p class="j-legend">A flag asks a person to look; it is not a finding about the vehicle or driver.</p>`;
  $('#exceptions').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) select(+li.dataset.i, 'exception');
  });
}

function nowLocal() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: journal.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}:${g('second')}`;
}

function renderAudit() {
  const viewed = nowLocal();
  $('#audit').innerHTML = `
    <h2 id="h-audit">Audit</h2>
    <dl class="j-auditlist">
      <div><dt>Generated by</dt><dd>${esc(journal.generatedBy)}<small class="mono">${esc(journal.generatedAt)}</small></dd></div>
      <div><dt>Source</dt><dd>${esc(journal.track)}</dd></div>
      <div><dt>Viewed by</dt><dd>${esc(journal.viewedBy)}<small class="mono">${viewed}</small></dd></div>
      <div><dt>Exported at</dt><dd class="mono" id="exported">not exported yet</dd></div>
      <div><dt>Export hash</dt><dd class="mono" id="hash" title="SHA-256 of the timeline CSV">computing…</dd></div>
      <div class="j-wide2"><dt>Activity</dt><dd><ul class="j-activity" id="activity"><li><span class="mono">${viewed}</span> journal opened</li></ul></dd></div>
    </dl>
    <div class="j-actions">
      <button class="j-btn primary" id="pdf" title="Opens the print dialog; choose Save as PDF">Download PDF</button>
      <button class="j-btn" id="csv">Export CSV</button>
    </div>`;
  $('#pdf').onclick = () => {
    stampExport('PDF export (print)');
    window.print();
  };
  $('#csv').onclick = downloadCsv;
}

function stampExport(what = 'exported') {
  state.exportedAt = nowLocal();
  $('#exported').textContent = `${state.exportedAt} ${journal.tz}`;
  log(what);
}

function log(text) {
  const li = document.createElement('li');
  li.innerHTML = `<span class="mono">${nowLocal()}</span> `;
  li.append(text);
  $('#activity')?.append(li);
}

function downloadCsv() {
  const csv = timelineCsv();
  stampExport('CSV export');
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${journal.id}-timeline.csv` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// A section folded to its heading line with a + (inspection findings, driver); the heading or + opens it.
function foldable(section) {
  const h = section.querySelector('h2');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'j-fold';
  h.prepend(btn);
  const set = (open) => {
    section.classList.toggle('j-folded', !open);
    btn.textContent = open ? '−' : '+';
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', `${open ? 'Fold' : 'Open'} ${h.textContent.replace(/^[+−]/, '').trim().split(/\s{2,}/)[0]}`);
  };
  h.addEventListener('click', (e) => {
    if (e.target.closest('a, input, button:not(.j-fold)')) return;
    set(section.classList.contains('j-folded'));
  });
  set(false);
  return { open: () => set(true), get isOpen() { return !section.classList.contains('j-folded'); } };
}

// Under the site plan: the selected event's replay clip, or the "no video" mark.
function showMapClip(i) {
  const box = $('#map-clip');
  if (!box) return;
  const r = rows[i];
  box.innerHTML = r ? `<p class="j-mapclip-h"><b class="mono">#${r.n}</b> ${esc(r.event)} <span class="mono">${r.t}</span></p>${clipHtml(r.still, { opr: r.opr, cam: r.cam })}` : '';
  startClips(box);
}

export function select(i, from) {
  if (i == null || Number.isNaN(i) || !rows[i] || rows[i].gap) return;
  state.sel = i;
  showMapClip(i);
  for (const el of document.querySelectorAll('[data-i]')) el.classList.toggle('sel', +el.dataset.i === i);
  const r = rows[i];
  for (const el of document.querySelectorAll('.j-card')) el.classList.toggle('cam', el.querySelector('b.mono')?.textContent === r.cam);
  map?.select(i);
  const row = document.querySelector(`#timeline tr[data-i="${i}"]`);
  if (from === 'inspect') return row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  requestAnimationFrame(() => reveal(from === 'table' || from === 'url' ? row : null));
}

// Bring the site plan and the replay under it into view together, moving no more than needed and keeping the clicked
// row in view when that still fits; if the window is too short, the replay stays whole and the plan gives way at the top.
let glide = null;
function reveal(row, pass = 0) {
  const top = ($('.j-bar')?.getBoundingClientRect().bottom ?? 0) + 8, bottom = innerHeight - 8;
  const a = $('#map .j-mapbox')?.getBoundingClientRect(), b = $('#map-clip')?.getBoundingClientRect();
  if (!a || !b) return;
  // scroll offsets d (added to scrollY) that keep [a.top, b.bottom] on screen; when too tall, the replay wins
  let lo = b.bottom - bottom, hi = a.top - top;
  // the plan's column is sticky: once stuck it rides along until its container (timeline beside it) runs out
  const sec = $('#map'), box = sec.parentElement.getBoundingClientRect(), sTop = parseFloat(getComputedStyle(sec).top);
  if (getComputedStyle(sec).position === 'sticky' && b.bottom - a.top <= bottom - top) {
    hi = Math.max(hi, box.bottom - (sTop + sec.getBoundingClientRect().height) - 0);
  }
  if (lo > hi) hi = lo;
  let d = Math.min(hi, Math.max(lo, 0));
  if (row) {
    const r = row.getBoundingClientRect();
    const rlo = Math.max(lo, r.bottom - bottom), rhi = Math.min(hi, r.top - top);
    if (rlo <= rhi) d = Math.min(rhi, Math.max(rlo, 0));
  }
  if (Math.abs(d) < 2) return;
  cancelAnimationFrame(glide);
  const from = scrollY, to = Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, from + d)), t0 = performance.now(), T = 420;
  const step = (now) => {
    const u = Math.min(1, (now - t0) / T), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    window.scrollTo(0, from + (to - from) * e);
    if (u < 1) glide = requestAnimationFrame(step);
    else if (pass < 1) requestAnimationFrame(() => reveal(row, pass + 1)); // a sticky column can settle elsewhere once
  };
  glide = requestAnimationFrame(step);
}

function setView(v) {
  document.documentElement.dataset.view = v;
  $('#doc').hidden = v !== 'full';
  $('#panel-view').hidden = v !== 'panel';
  for (const b of document.querySelectorAll('#view-seg button')) b.classList.toggle('on', b.dataset.v === v);
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  for (const b of document.querySelectorAll('#theme-seg button')) b.classList.toggle('on', b.dataset.v === t);
  $('.p-backdrop').src = t === 'night' ? '../preview/clean-default-night.jpg' : '../preview/clean-default-day.jpg';
}

// Inside the site's detail layer (?embed=1): Back to site, the inspection's Back to site and Esc ask the site to slide
// this page away instead of loading the site again.
function embedded() {
  if (!new URLSearchParams(location.search).has('embed') || window.parent === window) return;
  const leave = () => window.parent.postMessage('close-detail', location.origin);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.j-back, .i-site')) return;
    e.preventDefault();
    leave();
  });
  // registered before the inspection's and the disclaimer's own Esc, so it sees whether one of those had something open
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.querySelector('.j-inspect.full') || document.querySelector('.dsc-pop:not([hidden])')) return;
    leave();
  });
}

async function boot() {
  embedded();
  document.querySelector('.j-bar-note')?.insertAdjacentHTML('afterend', disclaimerHtml());
  wireDisclaimers();
  await footageReady;
  if (hasShots()) document.querySelector('.j-foot').textContent = 'UNOFFICIAL DEMO, not affiliated with any government agency or the bridge authority. SAMPLE DATA. Invented plates, trailer number, carrier and times. Truck close-ups are real footage from another site, mirrored; site pictures are renders of the port\'s 3D model from estimated pole cameras.';
  renderHead();
  renderSubject();
  renderTotals();
  renderTimeline();
  renderExceptions();
  renderAudit();
  const [pathData, meta] = await Promise.all(['journal/sample-path.json', 'journal/img/stills-meta.json'].map((u) => fetch(u).then((r) => {
    if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
    return r.json();
  })));
  renderSightings(meta);
  const fi = rows.findIndex((r) => r.inspect);
  inspection = createInspection($('#inspection'), {
    findings, recordedBy: RECORDED_BY, toolNote: TOOL_NOTE,
    findingRow: () => ({ i: fi, n: rows[fi].n, t: rows[fi].t, event: rows[fi].event }),
    onRow: (i) => select(i, 'inspect'),
  });
  const drv = createDriver($('#driver'), { getRef: () => $('#ref').value.trim(), focusRef: () => $('#ref').focus(), log });
  // both start folded to one line; the driver's own guard rails apply once it is opened
  const inspFold = foldable($('#inspection')), drvFold = foldable($('#driver'));
  const openInspection = () => {
    inspFold.open();
    inspection.full(true);
  };
  $('#timeline').addEventListener('click', (e) => {
    if (!e.target.closest('[data-open-inspect]')) return;
    e.preventDefault();
    openInspection();
  });
  $('#subject').addEventListener('click', (e) => e.target.closest('.d-jump') && drvFold.open());
  map = createMap($('#map'), { pathData, meta, rows, cameras }, (i) => select(i, 'map'));
  $('#map').insertAdjacentHTML('beforeend', '<div class="j-mapclip" id="map-clip"><p class="j-legend">Select an event to replay its part of the visit.</p></div>');
  renderPanel($('#panel'), { meta });
  sha256(timelineCsv()).then((h) => {
    state.hash = h;
    $('#hash').textContent = h ? `sha256 ${h.slice(0, 16)}…` : 'unavailable (no secure context)';
    if (h) $('#hash').title = `SHA-256 of the timeline CSV: ${h}`;
  });
  window.addEventListener('beforeprint', () => state.exportedAt || stampExport());
  for (const b of document.querySelectorAll('#view-seg button')) b.onclick = () => setView(b.dataset.v);
  for (const b of document.querySelectorAll('#theme-seg button')) b.onclick = () => setTheme(b.dataset.v);
  const q = new URLSearchParams(location.search);
  if (q.get('theme') === 'night') setTheme('night');
  if (q.get('view') === 'panel') setView('panel');
  if (q.has('ref')) $('#ref').value = q.get('ref'), $('#ref').dispatchEvent(new Event('input'));
  if (q.get('driver') === 'open' && $('#ref').value) $('#driver [data-act="open"]').click();
  if (q.has('sel')) select(+q.get('sel'), 'url');
  if (q.get('inspect') === 'full' || document.documentElement.dataset.inspect === 'full') inspection.ready.then(openInspection);
  window.__journal = { select, rows, timelineCsv, events, state, inspection, drv };
}

boot().catch((e) => {
  console.error(e);
  const p = document.createElement('p');
  p.className = 'j-error';
  p.textContent = `The journal could not load its sample files: ${e.message}`;
  document.body.prepend(p);
});
