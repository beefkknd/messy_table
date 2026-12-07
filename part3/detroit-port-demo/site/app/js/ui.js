// Page chrome: view switch, day/dusk, saved views, traffic controls, tabs, keyboard shortcuts.
import { hhmm } from './solar.js';

export function createUi({ app, views, mover, traffic, daylight, mapView, labelPanel, site, data, fly }) {
  const $ = (s) => document.querySelector(s);
  const root = $('#app');
  const state = { mode: '3d', paused: false, speed: 1, linked: true };
  const linkFns = [];

  const [title, ...rest] = (site.meta.name || 'Port of entry').split(',');
  $('#site-name').textContent = title.trim();
  $('#site-sub').textContent = rest.join(',').trim() || site.meta.id;
  document.title = `${title.trim()} · Port viewer · unofficial demo`;
  $('#stub-chip').hidden = !data.stub;
  $('#credit').textContent = `Map data ${site.meta.licence || '© OpenStreetMap contributors'}${data.stub ? ' · development stub data' : ''}`;
  if (data.stub) $('#places-note').textContent = 'Stub places (made-up names, not real)';

  // What this site has: the sample journal and cameras only where meta.features asks; traffic only with routes.
  const { features } = site.meta;
  const hasTraffic = site.routes.length > 0;
  const absent = new Set([!features.journal && 'journal', !features.cameras && 'cams', !hasTraffic && 'trafficctl', !hasTraffic && 'bottom'].filter(Boolean));
  for (const k of absent) {
    $(`#menu [data-item="${k}"]`)?.remove();
    root.dataset[k] = 'off';
  }
  if (!hasTraffic) {
    $('.dock-tab.bottom')?.remove();
    $('.topbar .chip.sim')?.remove();
    root.dataset.traffic = 'none';
  }
  if (!features.journal && !features.cameras) {
    // nothing left in the folded menu: open it with everything showing
    $('#menu > h6')?.remove();
    $('#menu-more-btn')?.remove();
    $('#menu-more').hidden = false;
  }

  function seg(el, fn) {
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      for (const x of el.querySelectorAll('button')) x.classList.toggle('on', x === b);
      fn(b.dataset.v);
    });
  }

  function setMode(m) {
    state.mode = m;
    root.dataset.mode = m;
    for (const x of $('#mode').querySelectorAll('button')) x.classList.toggle('on', x.dataset.v === m);
    if (m === '2d') {
      fly.setActive(false);
      app.unfollow();
    }
    mapView.set(m);
  }
  seg($('#mode'), setMode);

  // Time of day: Now and four quick stops; the clock and sunrise/sunset are shown in local time.
  const nowBtn = $('#tod-now');
  const presetMinutes = (k) => {
    const t = daylight.times;
    return { morning: (t.rise ?? 450) + 75, noon: t.noon, dusk: (t.set ?? 1050) + 14, night: 22 * 60 }[k];
  };
  nowBtn.onclick = () => {
    daylight.now();
    nowBtn.classList.add('on');
    for (const b of $('#tod-presets').querySelectorAll('button')) b.classList.remove('on');
  };
  seg($('#tod-presets'), (k) => {
    daylight.setTime(presetMinutes(k), { glide: true });
    nowBtn.classList.remove('on');
  });
  function showClock() {
    const m = daylight.state.minutes;
    $('#clock').textContent = hhmm(m);
    const date = new Date(`${daylight.day.iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    $('#clock-sub').textContent = `Detroit · ${date}${daylight.state.live ? '' : ' · set'}`;
    const t = daylight.times;
    $('#suntimes').textContent = `Sunrise ${hhmm(t.rise)} · Sunset ${hhmm(t.set)}`;
  }
  setInterval(showClock, 250);
  showClock();

  // Night in one click, beside the clock: on is the Night preset of the time strip, whichever set it; the next click
  // returns to what was shown before (Now unless a time was set).
  const nightBtn = $('#night-btn'), nightPreset = $('#tod-presets [data-v="night"]');
  let beforeNight = null;
  const paintNight = () => {
    const on = nightPreset.classList.contains('on');
    nightBtn.classList.toggle('on', on);
    nightBtn.setAttribute('aria-pressed', String(on));
  };
  nightBtn.onclick = () => {
    if (!nightPreset.classList.contains('on')) {
      beforeNight = { live: daylight.state.live, minutes: daylight.state.goal, preset: $('#tod-presets button.on')?.dataset.v || null };
      nightPreset.click();
    } else if (!beforeNight || beforeNight.live) {
      nowBtn.click();
    } else {
      const b = $(`#tod-presets [data-v="${beforeNight.preset}"]`);
      if (b) b.click();
      else {
        daylight.setTime(beforeNight.minutes, { glide: true });
        nightPreset.classList.remove('on');
      }
    }
    paintNight();
  };
  $('#timebar').addEventListener('click', (e) => e.target.closest('#tod-now, #tod-presets button') && paintNight());

  $('#link-live').addEventListener('change', (e) => {
    state.linked = e.target.checked;
    for (const fn of linkFns) fn();
  });
  // What is shown. Every load starts clean (scene, site name, clock, simulated tag); ?panels=open or a list
  // (live, places, labels, stats, view, time, traffic, journal, cameras) opens some. H swaps clean and what was open.
  // The radar is not an item: it always sits in the top left corner.
  // The mock-truck journal and the places/labels panel share the right edge, so opening one closes the other.
  const ITEMS = ['left', 'right', 'bottom', 'viewctl', 'timectl', 'trafficctl', 'journal', 'cams'].filter((k) => !absent.has(k));
  const ALIAS = { live: 'left', places: 'right', labels: 'right', stats: 'bottom', sim: 'bottom', view: 'viewctl', time: 'timectl', traffic: 'trafficctl', journal: 'journal', cameras: 'cams', cams: 'cams' };
  const RIVAL = { right: 'journal', journal: 'right' };
  const layoutFns = [];
  const current = () => Object.fromEntries(ITEMS.map((k) => [k, root.dataset[k] === 'on']));
  const anyOpen = () => ITEMS.some((k) => root.dataset[k] === 'on');
  let remembered = null;
  try {
    remembered = JSON.parse(sessionStorage.getItem('port-layout') || 'null');
  } catch {
    remembered = null;
  }
  function remember() {
    remembered = current();
    try {
      sessionStorage.setItem('port-layout', JSON.stringify(remembered));
    } catch {
      /* session memory is a convenience */
    }
  }
  function relayout() {
    layoutFns.forEach((fn) => fn());
    paintMenu();
    requestAnimationFrame(placeMenu);
  }
  function applyLayout(st) {
    for (const k of ITEMS) root.dataset[k] = st[k] ? 'on' : 'off';
    relayout();
  }
  function setItem(k, on) {
    root.dataset[k] = on ? 'on' : 'off';
    if (on && RIVAL[k]) root.dataset[RIVAL[k]] = 'off';
    if (anyOpen()) remember();
    relayout();
  }
  function toggleClean() {
    if (anyOpen()) {
      remember();
      applyLayout({});
    } else applyLayout(remembered && Object.values(remembered).some(Boolean) ? remembered : Object.fromEntries(ITEMS.map((k) => [k, k !== 'journal'])));
  }
  function openSideTab(t) {
    const open = root.dataset.right === 'on' && root.dataset.tab === t;
    if (!open) $('#side').querySelector(`.tabs [data-tab="${t}"]`).click();
    setItem('right', !open);
  }
  const menu = $('#menu'), menuBtn = $('#menu-btn');
  function paintMenu() {
    for (const b of menu.querySelectorAll('[data-item]')) {
      const k = b.dataset.item;
      const on = k === 'places' || k === 'labels' ? root.dataset.right === 'on' && root.dataset.tab === k : root.dataset[k] === 'on';
      b.classList.toggle('on', on);
    }
  }
  // The menu drops below the button, beside (to the left of) whatever stands on the right under it: the journal, the
  // places / labels panel or the edge tab, so the menu and what it opened are both fully visible.
  const RIGHT_SIDE = ['#jpanel', '#side', '.dock-tab.right'];
  const leftLimit = () => Math.max(0, ...['#live', '.views', '#radar'].map((sel) => document.querySelector(sel)).filter((el) => el && getComputedStyle(el).display !== 'none').map((el) => el.getBoundingClientRect().right + 10));
  function placeMenu() {
    if (menu.hidden) return;
    menu.style.right = '0px';
    const right0 = menu.getBoundingClientRect().right;
    // step left past each thing it covers
    for (let k = 0; k < RIGHT_SIDE.length; k++) {
      const m = menu.getBoundingClientRect();
      let left = Infinity;
      for (const sel of RIGHT_SIDE) {
        const el = document.querySelector(sel);
        if (!el || getComputedStyle(el).display === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top) left = Math.min(left, r.left);
      }
      if (left === Infinity) break;
      // never onto the left-hand furniture (Live, View, the radar)
      if (left - 10 - m.width < leftLimit()) break;
      menu.style.right = `${Math.ceil(right0 - left + 10)}px`;
    }
  }
  const showMenu = (on) => {
    menu.hidden = !on;
    menuBtn.setAttribute('aria-expanded', String(on));
    menuBtn.classList.toggle('on', on);
    placeMenu();
  };
  menuBtn.onclick = (e) => {
    e.stopPropagation();
    showMenu(menu.hidden);
  };
  document.addEventListener('pointerdown', (e) => !menu.hidden && !e.target.closest('#menu, #menu-btn') && showMenu(false));
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch((e) => app.toast(`Full screen is not available here (${e.message}).`, true));
  };
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.item;
    if (b.dataset.act === 'more') {
      // the menu opens folded to the two demo items; + shows the rest and folds them again
      const more = $('#menu-more'), open = more.hidden;
      more.hidden = !open;
      b.setAttribute('aria-expanded', String(open));
      b.querySelector('b').textContent = open ? '−' : '+';
      b.querySelector('small').textContent = open ? 'fewer' : 'more controls and panels';
      return placeMenu();
    }
    // tick-box items stay open so several can be set at once; the journal and the screen actions close the menu
    if (k === 'journal' || b.dataset.act) showMenu(false);
    if (k === 'places' || k === 'labels') openSideTab(k);
    else if (k) setItem(k, root.dataset[k] !== 'on');
    else if (b.dataset.act === 'clean') toggleClean();
    else if (b.dataset.act === 'full') toggleFullscreen();
  });
  for (const b of document.querySelectorAll('.dock-tab[data-panel]')) b.onclick = () => setItem(b.dataset.panel, true);
  // every panel closes in place with its own ×; pointerdown, since the stats strip re-renders twice a second
  document.addEventListener('pointerdown', (e) => {
    const x = e.target.closest('.panel-x[data-close]');
    if (!x || e.button !== 0) return;
    e.preventDefault();
    setItem(x.dataset.close, false);
  });
  window.addEventListener('resize', relayout);
  seg($('#speed'), (v) => (state.speed = +v));
  seg($('#density'), (v) => (traffic.cfg.density = +v));

  const nav = $('#views');
  const viewButtons = [];
  for (const v of views) {
    const b = document.createElement('button');
    b.innerHTML = `<kbd>${v.key}</kbd>`;
    b.append(v.name);
    b.onclick = () => {
      setMode('3d');
      fly.setActive(false);
      app.unfollow();
      mover.fly(v.pos, v.target);
    };
    nav.appendChild(b);
    viewButtons.push(b);
  }

  seg($('#nav-mode'), (v) => fly.setActive(v === 'fly'));

  const play = $('#play');
  function setPaused(p) {
    state.paused = p;
    play.textContent = p ? '▶' : '❚❚';
    play.classList.toggle('on', p);
  }
  play.onclick = () => setPaused(!state.paused);
  $('#follow-truck').onclick = () => app.followKind('commercial');
  $('#follow-car').onclick = () => app.followKind('passenger');
  $('#follow-stop').onclick = () => app.unfollow();
  $('#follow-cam').onclick = () => app.toggleCameraFollow();

  const side = $('#side');
  let tab = 'places';
  side.querySelector('.tabs').addEventListener('click', (e) => {
    const t = e.target.dataset.tab;
    if (!t) return;
    tab = t;
    for (const b of side.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === t);
    for (const p of side.querySelectorAll('.pane')) p.classList.toggle('on', p.dataset.pane === t);
    root.dataset.tab = t;
    if (t !== 'labels') {
      labelPanel.setTool('select');
      labelPanel.clearPick();
    }
  });
  root.dataset.tab = tab;
  const wanted = new URLSearchParams(location.search).get('panels');
  const first = {};
  for (const w of (wanted || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (w === 'open' || w === 'all') ITEMS.filter((k) => k !== 'journal').forEach((k) => (first[k] = true));
    else if (ALIAS[w]) first[ALIAS[w]] = true;
  }
  if (/labels/.test(wanted || '') && !/places/.test(wanted || '')) side.querySelector('.tabs [data-tab="labels"]').click();
  if (first.journal) first.right = false;
  applyLayout(first);

  window.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea, select')) return;
    const v = views.find((x) => x.key === e.key);
    if (v) return viewButtons[views.indexOf(v)]?.click();
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault();
      setPaused(!state.paused);
    } else if (k === 'm') setMode(state.mode === '3d' ? '2d' : '3d');
    else if (k === 't') app.followKind('commercial');
    else if (k === 'h') toggleClean();
    else if (k === 'f') toggleFullscreen();
    else if (k === 'l') side.querySelector('.tabs [data-tab="labels"]').click();
    else if (k === 'v') fly.setActive(!fly.active);
    else if (k === 'escape') {
      showMenu(false);
      labelPanel.setTool('select');
      app.unfollow();
      app.select(null);
    } else if ((k === 'delete' || k === 'backspace') && app.selected() && app.labels.get(app.selected())) {
      app.labels.remove(app.selected());
      app.select(null);
    }
  });

  // Deep links: ?view=2 (or a view id), ?light=dusk, ?mode=map
  function applyParams(q, jump) {
    const v = views.find((x) => x.key === q.get('view') || x.id === q.get('view'));
    if (v) jump(v);
    const preset = q.get('time');
    if (preset) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(preset);
      daylight.setTime(m ? +m[1] * 60 + +m[2] : presetMinutes(preset));
      nowBtn.classList.remove('on');
    }
    if (q.get('mode') === 'map') setMode('2d');
  }

  return {
    applyParams,
    onLink: (fn) => linkFns.push(fn),
    onLayout: (fn) => layoutFns.push(fn),
    get linked() {
      return state.linked;
    },
    get mode() {
      return state.mode;
    },
    get paused() {
      return state.paused;
    },
    get speed() {
      return state.speed;
    },
    get labelling() {
      return tab === 'labels' && root.dataset.right === 'on';
    },
    setMode,
    setItem,
    showFly(on, speed) {
      for (const x of $('#nav-mode').querySelectorAll('button')) x.classList.toggle('on', (x.dataset.v === 'fly') === on);
      $('#fly-hint').hidden = !on;
      $('#fly-speed').textContent = `${Math.round(speed ?? fly.speed)} m/s`;
      root.dataset.fly = on ? 'on' : 'off';
    },
    showFollow(on, cam) {
      $('#follow-stop').hidden = !on;
      $('#follow-cam').hidden = !on;
      $('#follow-cam').classList.toggle('on', cam);
      $('#follow-cam').textContent = cam ? 'Camera: follow' : 'Camera: free';
    },

  };
}
