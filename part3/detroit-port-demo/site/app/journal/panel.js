// The journal as a narrow side panel: shown in the mock page and docked in the app for the mock truck.
// Options: kicker text, onOpen (adds an Open full journal footer), onInspect, onClose, onRow (rows become selectable),
// onSpread (adds the Spread on map / Back to list button; the panel folds to its head while spread), onDetail (adds a
// Detail button beside it) and onHover.
import { journal, subject } from './sample-journal.js';
import { rows, totals, fmtDur } from './model.js';
import { closeUp, subjectFields } from './footage.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function renderPanel(root, { onOpen, onInspect, onClose, onRow, onSpread, onDetail, onHover, kicker = 'Vehicle journal' }) {
  const f = Object.fromEntries(subjectFields().map((x) => [x.k, x]));
  const t = totals;
  const item = (r, i) => r.gap
    ? `<li class="gap"><span class="mono">${r.t}</span><i></i><span><b>Not observed</b> ${fmtDur(r.dur)}<small>${esc(r.where)}</small></span></li>`
    : `<li class="${r.flag ? 'flag' : ''}" data-i="${i}"${onRow ? ' tabindex="0"' : ''}><span class="mono">${r.n ? `<b class="p-n">${r.n}</b>` : ''}${r.t}</span>${r.still ? `<img src="${closeUp(r.still)}" alt="" loading="lazy">` : '<span class="j-oprthumb">OPR</span>'}
        <span>${esc(r.event)}${r.flag ? ' <em class="j-review">Review</em>' : ''}<small>${esc(r.where)} · ${r.cam || 'entered by operator'}</small></span></li>`;
  root.innerHTML = `
    <header class="p-head">
      <p class="p-kicker">${esc(kicker)} <span class="j-sample">Sample data</span></p>
      <button class="p-x" type="button" title="${onClose ? 'Close' : 'Close (mock)'}" aria-label="Close">✕</button>
    </header>
    <div class="p-id">
      <img src="${closeUp(subject.front.still)}" alt="Front of the vehicle">
      <div><b class="p-plate">${esc(f['Licence plate'].v)}</b><span>${esc(f['Licence plate'].sub.split(' ·')[0])} · read ${f['Licence plate'].conf.toFixed(2)}</span>
        <span>${esc(f['Vehicle class'].v)}</span><span>${esc([f.Colour.v, f.Colour.sub].filter(Boolean).join(', '))}</span></div>
    </div>
    ${onSpread ? `<div class="p-spreadbar"><span class="p-count"><b>${rows.filter((r) => !r.gap).length} events</b>${t.exceptions ? ` · <span class="warn">${t.exceptions} to review</span>` : ''}</span>
      <span class="p-spreadacts">${onDetail ? '<button type="button" class="j-btn small p-detailbtn" title="The full dossier of this truck">Detail</button>' : ''}<button type="button" class="j-btn small primary p-spreadbtn" aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 14V3.5M3 3.5h8l-2 2.5 2 2.5H3"/></svg><span>Spread on map</span></button></span></div>` : ''}
    <dl class="p-facts">
      <div><dt>Trailer</dt><dd class="mono">${esc(f['Trailer plate'].v)}</dd></div>
      <div><dt>Trailer unit</dt><dd class="mono">${esc(f['Trailer unit'].v)}</dd></div>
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
    <div class="p-listwrap"><ol class="p-list${onRow ? ' pick' : ''}">${rows.map(item).join('')}</ol></div>
    ${onOpen ? `<footer class="p-foot">
      <button class="j-btn primary" type="button" data-act="open">Open full journal</button>
      ${onInspect ? '<button class="j-btn" type="button" data-act="inspect">Inspection view</button>' : `<span>${esc(journal.id)}</span>`}
    </footer>` : ''}`;
  root.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'open') return onOpen?.();
    if (act === 'inspect') return onInspect?.();
    if (e.target.closest('.p-x')) return onClose?.();
    if (e.target.closest('.p-spreadbtn')) return onSpread?.();
    if (e.target.closest('.p-detailbtn')) return onDetail?.();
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
  const list = root.querySelector('.p-list');
  if (onHover) {
    list.addEventListener('pointerover', (e) => onHover(e.target.closest('li[data-i]') ? +e.target.closest('li[data-i]').dataset.i : null));
    list.addEventListener('pointerleave', () => onHover(null));
  }
  return {
    // Fold to the head (identity, button, count) while spread, so the map gets the room; animated by height.
    setSpread(on) {
      const btn = root.querySelector('.p-spreadbtn');
      if (!btn || root.classList.contains('folded') === on) return;
      const h0 = root.getBoundingClientRect().height;
      root.getAnimations().forEach((a) => a.cancel());
      root.classList.add('folding');
      root.classList.toggle('folded', on);
      const bar = root.querySelector('.p-spreadbar');
      const h1 = on ? bar.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 1 : root.getBoundingClientRect().height;
      for (const el of root.children) if (!el.matches('.p-head, .p-id, .p-spreadbar')) el.inert = on;
      btn.setAttribute('aria-pressed', String(on));
      btn.querySelector('span').textContent = on ? 'Back to list' : 'Spread on map';
      root.querySelector('.p-count b').textContent = `${rows.filter((r) => !r.gap).length} events${on ? ' on the map' : ''}`;
      root.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 340, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' }).finished
        .then(() => root.classList.remove('folding'), () => {});
    },
    // rows whose flags are pinned up on the map
    markPins(set) {
      for (const li of list.querySelectorAll('li[data-i]')) li.classList.toggle('pinned', set.has(+li.dataset.i));
    },
    select(i) {
      for (const li of root.querySelectorAll('li[data-i]')) li.classList.toggle('sel', +li.dataset.i === i);
      root.querySelector(`li[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
  };
}
