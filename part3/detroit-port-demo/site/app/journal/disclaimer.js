// The "Unofficial demo" chip and its statement, for the site header, the dossier bar and the inspection bar. A click
// opens the statement; a second click, a click elsewhere or Esc closes it.
export const STATEMENT = 'Unofficial demo. Not affiliated with, approved by or connected to any government agency or the bridge authority. '
  + 'The site layout comes from public map data. Traffic is simulated; the truck, driver, plates, findings and X-ray shapes are invented sample data. '
  + 'Camera footage is from another place.';

let n = 0;
export function disclaimerHtml(extra = '') {
  const id = `dsc-${++n}`;
  return `<span class="dsc ${extra}"><button class="dsc-chip" type="button" aria-expanded="false" aria-controls="${id}" title="About this page">Unofficial demo</button>`
    + `<span class="dsc-pop" id="${id}" role="note" hidden>${STATEMENT}</span></span>`;
}

let wired = false;
export function wireDisclaimers() {
  if (wired) return;
  wired = true;
  const closeAll = (except) => {
    for (const w of document.querySelectorAll('.dsc')) {
      if (w === except) continue;
      w.querySelector('.dsc-pop').hidden = true;
      w.querySelector('.dsc-chip').setAttribute('aria-expanded', 'false');
    }
  };
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('.dsc-chip');
    if (!chip) return e.target.closest('.dsc-pop') || closeAll();
    const w = chip.closest('.dsc'), pop = w.querySelector('.dsc-pop');
    closeAll(w);
    pop.hidden = !pop.hidden;
    chip.setAttribute('aria-expanded', String(!pop.hidden));
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeAll());
}
