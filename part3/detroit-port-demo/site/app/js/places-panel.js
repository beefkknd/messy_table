// The Places tab: the short list of well-known places, sorted by rank or distance; click to fly there.
import { GROUP_CODE } from './mapdraw.js';
import { fmtDistance } from './geo.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createPlacesPanel(root, places, app) {
  const list = root.querySelector('#place-list');
  const sortSeg = root.querySelector('#place-sort');
  let sort = places.some((p) => Number.isFinite(p.rank)) ? 'rank' : 'distance';

  function render() {
    for (const b of sortSeg.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === sort);
    const sorted = [...places].sort((a, b) => (sort === 'rank' ? (a.rank ?? 1e9) - (b.rank ?? 1e9) : a.distance_m - b.distance_m));
    list.innerHTML = sorted
      .map((p) => `<li data-id="${esc(p.id)}" class="${p.id === app.selected() ? 'sel' : ''}"><span class="pcode" title="${esc(p.group)}">${GROUP_CODE[p.group] || 'PL'}</span>
        <b class="${(p.rank ?? 99) <= 5 ? 'r1' : ''}">${esc(p.name)}</b><small>${Number.isFinite(p.rank) ? `#${p.rank} · ` : ''}${esc(p.group)} · ${fmtDistance(p.distance_m)} from the port</small></li>`)
      .join('') || '<li class="empty">No places in the data.</li>';
  }
  sortSeg.addEventListener('click', (e) => {
    if (!e.target.dataset.v) return;
    sort = e.target.dataset.v;
    render();
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li) app.goToPlace(places.find((p) => p.id === li.dataset.id));
  });
  render();
  return { render };
}
