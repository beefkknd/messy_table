// One clock, one moment, three drawings. This file holds the chosen scene and the time, loads a view's scenes when the
// view is chosen, and on each tick works the moment out once and hands that same moment to every drawing.
(function (VP) {
  const E = window.PlayerEngine, B = VP.base;
  const state = { chunk: 'A', choice: 'continue', motion: 'through', me: 'S', cross: '----', far: 'none' };
  const clock = { t: 0, playing: true, speed: 1, loop: true, stopAtEvents: false };
  let scene = null, view = null, dirty = true, lastTick = null, lastFrameAt = 0, wanted = 0;

  const frameOf = (t) => Math.round(t * scene.fps) / scene.fps;
  const figure = (id) => document.getElementById(id);
  const v3d = VP.canvas(figure('v3d'), (ctx, w, h, m) => VP.draw3d(ctx, w, h, m, view, state.chunk));
  const vbox = VP.canvas(figure('vbox'), (ctx, w, h, m) => VP.drawBoxes(ctx, w, h, m, view, VP.marksAt(clock.t, m)));
  const vplan = VP.canvas(figure('vplan'), (ctx, w, h, m) => VP.drawPlan(ctx, w, h, m, view, state.chunk, scene));
  VP.invalidate = () => { dirty = true; };

  function fail(words) { const box = document.getElementById('fail'); box.textContent = words; box.hidden = !words; }

  // a view's scenes ride in their own script file, fetched the first time the view is chosen
  function load(chunk) {
    const name = `PLAYER_GRID_${chunk}`;
    if (window[name]) return Promise.resolve(window[name]);
    return new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = B.chunks[chunk].file;
      tag.onload = () => (window[name] ? resolve(window[name]) : reject(new Error(`${tag.src} did not bring its scenes`)));
      tag.onerror = () => reject(new Error(`could not load ${tag.src}`));
      document.head.appendChild(tag);
    });
  }

  function remember() {
    const q = new URLSearchParams({ scene: VP.sceneId(state) });
    try { history.replaceState(null, '', '#' + q.toString()); } catch (e) { /* a page opened from a file may refuse; nothing depends on it */ }
  }

  // a scene's name back into the six choices
  function parse(id) {
    const m = /^([ANC])\.(continue|exit)\.(through|stands)\.me([SL])\.([-SL]{4})\.(none|waits[SL]|leaves[SL])$/.exec(id || '');
    return m ? { chunk: m[1], choice: m[2], motion: m[3], me: m[4], cross: m[5], far: m[6] === 'none' ? 'none' : `${m[6].slice(0, -1)} ${m[6].slice(-1)}` } : null;
  }

  function pick(change, restart) {
    const next = { ...state, ...change };
    delete next.farKind; delete next.farSize;
    const size = change.farSize || (state.far === 'none' ? 'S' : state.far.slice(-1));
    if (change.farKind) next.far = change.farKind === 'none' ? 'none' : `${change.farKind} ${size}`;
    if (change.farSize && state.far !== 'none') next.far = `${state.far.split(' ')[0]} ${change.farSize}`;
    const offers = B.chunks[next.chunk].offers;       // what this view does not offer falls back to what it does
    if (!offers[next.choice]) next.choice = 'continue';
    if (!offers[next.choice].includes(next.motion)) next.motion = 'through';
    const mine = ++wanted;
    return load(next.chunk).then((file) => {
      if (mine !== wanted) return;
      const key = VP.sceneId(next).split('.').slice(1).join('.');
      if (!file.scenes[key]) throw new Error(`the grid has no scene ${VP.sceneId(next)}`);
      Object.assign(state, next);
      scene = E.scene(B, state.chunk, key, file.scenes[key]);
      view = E.view(B, state.chunk);
      clock.t = 0;
      if (restart) clock.playing = true;
      lastTick = null;
      fail('');
      VP.controlsRefresh(state);
      VP.mapRefresh(state);
      VP.stripBuild(scene, view);
      remember();
      dirty = true;
    }).catch((err) => fail(`${err.message}. The page needs its data folder beside it.`));
  }

  // to a time: on the frame grid, or exactly (an event's own time lies between two frames)
  function seek(t, pause, exact) {
    if (!scene) return;
    clock.t = Math.min(Math.max(exact ? t : frameOf(t), 0), scene.duration);
    if (pause) clock.playing = false;
    lastTick = null;
    dirty = true;
  }

  function go(what) {
    if (!scene) return;
    const now = clock.t, times = [...new Set(scene.events.map((e) => e.t))];
    if (what === 'play') {
      if (!clock.playing && clock.t >= scene.duration - 1e-6) clock.t = 0;
      clock.playing = !clock.playing; lastTick = null; dirty = true;
    } else if (what === 'start') seek(0, false);
    else if (what === 'back') seek(now - 1 / scene.fps, true);
    else if (what === 'forward') seek(now + 1 / scene.fps, true);
    else if (what === 'next-event') { const t = times.find((x) => x > now + 1e-6); if (t !== undefined) seek(t, true, true); }
    else if (what === 'prev-event') { const t = times.filter((x) => x < now - 1e-6).pop(); if (t !== undefined) seek(t, true, true); }
  }

  function advance(now) {
    if (!clock.playing || lastTick === null) { lastTick = now; return; }
    const before = clock.t;
    let t = before + Math.min((now - lastTick) / 1000, 0.25) * clock.speed;     // a stalled tab does not leap ahead
    lastTick = now;
    if (clock.stopAtEvents) {
      const hit = scene.events.find((e) => e.t > before + 1e-6 && e.t <= t);
      if (hit) { t = hit.t; clock.playing = false; }
    }
    if (t >= scene.duration) {
      if (clock.loop && clock.playing) t = 0; else { t = scene.duration; clock.playing = false; }
    }
    clock.t = t;
    dirty = true;
  }

  function frame(now) {
    lastFrameAt = performance.now();
    if (!scene) return;
    advance(now);
    if (!dirty) return;
    dirty = false;
    const moment = E.moment(scene, view, clock.t);      // worked out once; every drawing below shows this same moment
    v3d.paint(moment);
    vbox.paint(moment);
    vplan.paint(moment);
    VP.mapMove(moment);
    VP.stripMove(clock.t, moment, clock.playing);
    VP.shown = { t: clock.t, moment };
  }

  const loop = (now) => { frame(now); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  // a pane that holds animation frames back is still drawn, a few times a second
  setInterval(() => { if (performance.now() - lastFrameAt > 300) frame(performance.now()); }, 200);

  VP.state = state;
  VP.clock = clock;
  VP.pick = pick;
  VP.seek = seek;
  document.getElementById('tables-link').href = B.study.page;
  VP.mapBuild(pick);
  VP.controlsBuild(pick, () => state);
  VP.stripWire({ seek, go, set: (change) => { Object.assign(clock, change); lastTick = null; } });
  // the address names the scene (and a time, to open paused there); a new address typed or followed is read again
  const fromAddress = () => {
    const q = new URLSearchParams(location.hash.slice(1));
    return pick(parse(q.get('scene')) || {}).then(() => { if (q.has('t')) seek(Number(q.get('t')) || 0, true); });
  };
  window.addEventListener('hashchange', fromAddress);
  fromAddress();
})(window.VP);
