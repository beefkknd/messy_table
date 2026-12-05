// The detail view (journal-mock.html, the dossier) opened inside the main page as a full-window layer that slides in
// from the right and back out, so the main page never unloads and he returns exactly where he left. The dossier page
// still works on its own; embedded (?embed=1) its Back to site asks this page to close the layer.
// While the layer covers the scene, onCover(true) lets the page pause its render loop, traffic and videos.
const SLIDE_MS = 340;

export function createDetailLayer({ onCover }) {
  const layer = document.createElement('div');
  layer.className = 'detail-layer';
  layer.hidden = true;
  document.body.append(layer);
  let frame = null, opener = null, title = document.title, state = 'closed'; // closed | loading | open | closing

  function ready(win) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const poll = () => (win.__journal || performance.now() - t0 > 6000 ? resolve() : setTimeout(poll, 50));
      poll();
    });
  }

  async function open(sel) {
    if (state !== 'closed') return;
    state = 'loading';
    opener = document.activeElement;
    opener?.classList.add('busy');
    frame = document.createElement('iframe');
    frame.title = 'Vehicle journal';
    frame.src = `journal-mock.html?from=site&embed=1${Number.isInteger(sel) ? `&sel=${sel}` : ''}`;
    layer.replaceChildren(frame);
    layer.hidden = false;
    layer.classList.remove('in');
    // slide only once the dossier has drawn, so there is never an empty page in between
    await new Promise((r) => frame.addEventListener('load', r, { once: true }));
    await ready(frame.contentWindow);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    opener?.classList.remove('busy');
    if (state !== 'loading') return;
    state = 'open';
    history.pushState({ detail: true }, '');
    layer.classList.add('in');
    title = document.title;
    document.title = frame.contentDocument?.title || title;
    setTimeout(() => {
      if (state === 'open') onCover?.(true);
      frame.contentWindow?.focus();
      frame.contentDocument?.querySelector('.j-back')?.focus({ preventScroll: true });
    }, SLIDE_MS);
  }

  // close: through history when the layer pushed an entry, so the browser's Back and ours do the same thing
  function close() {
    if (state === 'loading') {
      state = 'closed';
      layer.hidden = true;
      layer.replaceChildren();
      opener?.classList.remove('busy');
      return;
    }
    if (state !== 'open') return;
    if (history.state?.detail) history.back();
    else slideOut();
  }

  function slideOut() {
    if (state !== 'open') return;
    state = 'closing';
    onCover?.(false);
    layer.classList.remove('in');
    document.title = title;
    setTimeout(() => {
      layer.hidden = true;
      layer.replaceChildren();
      frame = null;
      state = 'closed';
      opener?.focus?.({ preventScroll: true });
    }, SLIDE_MS + 20);
  }

  window.addEventListener('popstate', () => state === 'open' && slideOut());
  window.addEventListener('message', (e) => {
    if (e.origin === location.origin && e.source === frame?.contentWindow && e.data === 'close-detail') close();
  });

  return {
    open,
    close,
    get isOpen() {
      return state === 'open';
    },
  };
}
