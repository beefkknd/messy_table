// Driver: one modest card showing what could be displayed if the client connects its own systems. Closed by default;
// opening needs a reference number and is written to the audit. Fictional person, no photo, masked numbers.
import { driver, journal } from './sample-journal.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const SILHOUETTE = `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" class="d-sil-bg"/><circle cx="32" cy="25" r="11" class="d-sil"/><path d="M12 60c2-12 10-18 20-18s18 6 20 18z" class="d-sil"/></svg>`;

export function createDriver(section, { getRef, focusRef, log }) {
  let open = false;
  const tag = (t) => `<span class="d-tag">${t}</span>`;
  section.innerHTML = '<h2 id="h-driver">Driver <small>illustration of what could be shown · sample data</small></h2><div class="d-wrap"></div>';
  const wrap = section.querySelector('.d-wrap');
  function render() {
    const v = driver.visits;
    wrap.innerHTML = `
      <div class="d-card${open ? ' open' : ''}">
        <div class="d-sum">
          <div class="d-photo">${SILHOUETTE}<small>No photo shown</small></div>
          <div class="d-lead">
            <p><b>Cameras do not identify drivers.</b> If the client connects its own systems, a short driver card like this could sit beside the journal.</p>
            <p class="d-guard">Opening it needs a reference / case number and is logged. Faces are never shown.</p>
          </div>
          <div class="d-act">
            ${open ? '<button class="j-btn small" type="button" data-act="close">Close</button>' : '<button class="j-btn primary" type="button" data-act="open">Open sample card</button>'}
            <small class="d-msg" aria-live="polite"></small>
          </div>
        </div>
        ${open ? `
        <div class="d-body">
          <div class="d-block">
            <h3>Identity ${tag('client system, sample')}</h3>
            <p class="d-name">${esc(driver.name)} <span class="j-sample">Fictional</span></p>
            <dl class="d-fields">${driver.fields.map((f) => `<div><dt>${esc(f.k)}</dt><dd>${esc(f.v)}${f.sub ? `<small>${esc(f.sub)}</small>` : ''}</dd></div>`).join('')}</dl>
          </div>
          <div class="d-block">
            <h3>Crossings at this port ${tag('derived from our journals')}</h3>
            <table class="d-table">
              <thead><tr><th>Date</th><th>Vehicle</th><th>Time on site</th><th>Secondary</th><th>Journal</th></tr></thead>
              <tbody>${v.map((x) => `<tr${x.here ? ' class="here"' : ''}><td class="mono">${x.date}</td><td class="mono">${x.plate}</td><td class="mono">${x.time}</td>
                <td>${x.secondary ? 'directed' : '—'}</td><td>${x.here ? '<span class="mono">this journal</span>' : `<a class="j-link mono" href="#" data-sample title="Sample link; that journal is not built">${x.id}</a>`}</td></tr>`).join('')}</tbody>
            </table>
            <ul class="d-notes">${driver.notes.map((n) => `<li class="${n.review ? 'review' : ''}">${n.review ? '<span class="j-review">Needs review</span>' : ''}${esc(n.text)}</li>`).join('')}</ul>
          </div>
        </div>` : ''}
      </div>`;
  }
  render();
  section.addEventListener('click', (e) => {
    if (e.target.closest('[data-sample]')) return e.preventDefault();
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'open') {
      const ref = getRef();
      if (!ref) {
        section.querySelector('.d-msg').textContent = 'Add a reference / case number in the header first.';
        focusRef();
        return;
      }
      open = true;
      log(`Driver card opened · ref ${ref}`);
      render();
    } else if (act === 'close') {
      open = false;
      render();
    }
  });
  return { open: () => ((open = true), render()), get isOpen() { return open; }, id: journal.id };
}
