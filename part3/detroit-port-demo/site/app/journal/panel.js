// The journal as a narrow side panel: shown in the mock page and docked in the app for the mock truck.
// Options: kicker text, onOpen (full journal), onInspect, onClose, onRow (rows become selectable).
import { journal, subject, iso6346Check } from './sample-journal.js';
import { rows, totals, fmtDur } from './model.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function renderPanel(root, { onOpen, onInspect, onClose, onRow, kicker = 'Vehicle journal' }) {
  const f = Object.fromEntries(subject.fields.map((x) => [x.k, x]));
  const box = f.Container, ok = iso6346Check(box.container).valid;
  const t = totals;
  const item = (r, i) => r.gap
    ? `<li class="gap"><span class="mono">${r.t}</span><i></i><span><b>Not observed</b> ${fmtDur(r.dur)}<small>${esc(r.where)}</small></span></li>`
    : `<li class="${r.flag ? 'flag' : ''}" data-i="${i}"${onRow ? ' tabindex="0"' : ''}><span class="mono">${r.n ? `<b class="p-n">${r.n}</b>` : ''}${r.t}</span>${r.still ? `<img src="journal/img/${r.still}-crop.jpg" alt="" loading="lazy">` : '<span class="j-oprthumb">OPR</span>'}
        <span>${esc(r.event)}${r.flag ? ' <em class="j-review">Review</em>' : ''}<small>${esc(r.where)} · ${r.cam || 'entered by operator'}</small></span></li>`;
  root.innerHTML = `
    <header class="p-head">
      <p class="p-kicker">${esc(kicker)} <span class="j-sample">Sample data</span></p>
      <button class="p-x" type="button" title="${onClose ? 'Close' : 'Close (mock)'}" aria-label="Close">✕</button>
    </header>
    <div class="p-id">
      <img src="journal/img/${subject.front.still}-crop.jpg" alt="Front of the vehicle, simulated camera view">
      <div><b class="p-plate">${esc(f['Licence plate'].v)}</b><span>${esc(f['Licence plate'].sub.split(' ·')[0])} · read ${f['Licence plate'].conf.toFixed(2)}</span>
        <span>${esc(f['Vehicle class'].v)}</span><span>${esc(f.Colour.v)}, ${esc(f.Colour.sub)}</span></div>
    </div>
    <dl class="p-facts">
      <div><dt>Trailer</dt><dd class="mono">${esc(f['Trailer plate'].v)}</dd></div>
      <div><dt>Container</dt><dd class="mono">${esc(box.v)} ${ok ? '<span class="j-pass">✓</span>' : ''}</dd></div>
      <div><dt>Carrier</dt><dd>${esc(f['Carrier as painted'].v)}</dd></div>
    </dl>
    <dl class="p-tiles">
      <div><dt>On site</dt><dd class="mono">${fmtDur(t.sec)}</dd></div>
      <div><dt>Stops</dt><dd>${t.stops}</dd></div>
      <div class="${t.exceptions ? 'warn' : ''}"><dt>Review</dt><dd>${t.exceptions}</dd></div>
    </dl>
    <div class="j-zones mini">${t.zones.map((z) => `<div class="j-zseg z-${z.id}" style="flex:${z.sec} 1 0" title="${z.name} ${fmtDur(z.sec)}"><span class="j-zbar">${z.unseen ? `<i class="j-unseen" style="width:${(z.unseen / z.sec) * 100}%"></i>` : ''}</span></div>`).join('')}</div>
    <p class="p-zones">${t.zones.map((z) => `${z.name} <b class="mono">${fmtDur(z.sec)}</b>`).join(' · ')}</p>
    <h6 class="p-h">Timeline <small>${esc(journal.date)} · ${esc(journal.tz)}</small></h6>
    <ol class="p-list${onRow ? ' pick' : ''}">${rows.map(item).join('')}</ol>
    <footer class="p-foot">
      <button class="j-btn primary" type="button" data-act="open">Open full journal</button>
      ${onInspect ? '<button class="j-btn" type="button" data-act="inspect">Inspection view</button>' : `<span>${esc(journal.id)}</span>`}
    </footer>`;
  root.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'open') return onOpen?.();
    if (act === 'inspect') return onInspect?.();
    if (e.target.closest('.p-x')) return onClose?.();
    const li = e.target.closest('li[data-i]');
    if (li && onRow) onRow(+li.dataset.i);
  };
  root.onkeydown = (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && onRow && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onRow(+li.dataset.i);
    }
  };
  return {
    select(i) {
      for (const li of root.querySelectorAll('li[data-i]')) li.classList.toggle('sel', +li.dataset.i === i);
      root.querySelector(`li[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
  };
}
