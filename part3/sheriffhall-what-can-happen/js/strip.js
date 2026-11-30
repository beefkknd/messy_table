// Under the views: the scene laid out in time (one lane per vehicle, coloured by the state the study gave it), the marks
// where something happens to a box, the playhead, and the words for what the camera sees and what explains it.
(function (VP) {
  const E = window.PlayerEngine, esc = VP.esc;
  const HOLD_S = 1.0;          // an event stays on show this long after the playhead passes it
  const el = (id) => document.getElementById(id);
  let scene = null, view = null, shownKey = null;

  const chip = (role) => `<i class="who" style="background:${VP.colour(role)}"></i>${esc(role)}`;

  VP.stripBuild = function (newScene, newView) {
    scene = newScene; view = newView; shownKey = null;
    const span = scene.duration || 1, pct = (t) => `${Math.min(Math.max(t / span, 0), 1) * 100}%`;
    el('strip-names').innerHTML = '<div class="tick-name">events</div>' + scene.cast.map((a) => `<div class="lane-name">${chip(a.role)} <span>${VP.sizeWord(a.size)}</span> <em data-state="${a.role}"></em></div>`).join('');
    el('strip-rows').innerHTML = scene.cast.map((a) => {
      const runs = a.runs, last = runs[runs.length - 1], parts = [];
      for (let i = 0; i + 1 < runs.length; i += 2) {
        const from = runs[i] * scene.step, to = (i + 3 < runs.length ? runs[i + 2] : last + 1) * scene.step, label = scene.labels[runs[i + 1]];
        parts.push(`<i class="st ${E.base(label)}${label.endsWith(' cut') ? ' cut' : ''}" style="left:${pct(from)};width:calc(${pct(Math.min(to, span))} - ${pct(from)});--c:${VP.colour(a.role)}" title="${esc(a.role)}: ${esc(VP.sayState(label))}, from ${from.toFixed(2)} s"></i>`);
      }
      return `<div class="lane">${parts.join('')}</div>`;
    }).join('');
    // events that fall on one step stand side by side instead of on top of each other
    const at = {};
    el('strip-ticks').innerHTML = scene.events.map((e, i) => {
      const n = at[e.step] = (at[e.step] || 0) + 1;
      return `<b class="tick" data-event="${i}" style="left:calc(${pct(e.t)} + ${(n - 1) * 5}px);background:${VP.colour(e.role)}" title="${e.t.toFixed(2)} s · ${esc(e.role)}: ${esc(e.event)}"></b>`;
    }).join('');
    el('event-list').innerHTML = scene.events.length ? scene.events.map((e, i) => `<li data-event="${i}"><span class="when">${e.t.toFixed(2)} s</span><span class="what">${chip(e.role)}: <b>${esc(e.event)}</b>
      <span class="why">${esc(e.why)}</span></span><span class="feeds">${VP.decisionChips(e.feeds)}</span></li>`).join('')
      : '<li class="none">Nothing happens to a box in this scene: every box that is there stays as it is.</li>';
  };

  // the vehicles an event has just happened to, for the box view: still boxed, or where the box was before it went
  VP.marksAt = function (t, moment) {
    const marks = {};
    for (const e of scene.events) {
      if (t < e.t || t - e.t > HOLD_S) continue;
      const now = moment.actors.find((a) => a.role === e.role);
      if (now && now.box && VP.boxKind(now.state) !== 'none') { marks[e.role] = { kind: 'now' }; continue; }
      if (e.ghost === undefined) {
        const before = E.moment(scene, view, Math.max(e.t - scene.step, 0)).actors.find((a) => a.role === e.role);
        e.ghost = before && before.box && VP.boxKind(before.state) !== 'none' ? before.box : null;
      }
      marks[e.role] = { kind: 'gone', box: e.ghost };
    }
    return marks;
  };

  function sayNow(t, moment) {
    const past = scene.events.filter((e) => e.t <= t + 1e-6), latest = past.length ? past[past.length - 1].t : null;
    const current = latest !== null && t - latest <= HOLD_S ? past.filter((e) => e.t === latest) : [];
    const key = current.length ? `e${latest}` : `n${scene.events.findIndex((e) => e.t > t + 1e-6)}|${moment.actors.filter((a) => a.box && VP.boxKind(a.state) !== 'none').map((a) => a.role).join()}`;
    for (const li of el('event-list').children) li.classList.toggle('on', current.length > 0 && li.dataset.event !== undefined && scene.events[li.dataset.event].t === latest);
    for (const tick of el('strip-ticks').children) tick.classList.toggle('on', current.length > 0 && scene.events[tick.dataset.event].t === latest);
    if (key === shownKey) return;
    shownKey = key;
    if (current.length) {
      const on = el('event-list').querySelector('.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
      el('now').innerHTML = current.map((e) => `<div class="event"><p class="seen"><span class="tag">the camera sees</span>${chip(e.role)}: <b>${esc(e.event)}</b></p>
        <p class="because"><span class="tag">in 3D</span>${esc(e.why)}</p>
        <p class="feeds"><span class="tag">a rule for</span>${VP.decisionChips(e.feeds)}<a class="row-link" href="${esc(VP.eventLink(e.event))}" target="_blank" rel="noopener">its row in the tables</a></p></div>`).join('');
      return;
    }
    const boxed = moment.actors.filter((a) => a.box && VP.boxKind(a.state) === 'own').map((a) => a.role), next = scene.events.find((e) => e.t > t + 1e-6);
    el('now').innerHTML = `<div class="quiet"><p><span class="tag">the camera sees</span>${boxed.length ? `${boxed.length} ${boxed.length > 1 ? 'boxes' : 'box'} of their own (${esc(boxed.join(', '))}); nothing is changing.` : 'no box of its own.'}</p>
      <p>${next ? `<span class="tag">next</span>${chip(next.role)}: ${esc(next.event)}, at ${next.t.toFixed(2)} s <button class="jump" data-go="next-event">go there</button>` : '<span class="tag">next</span>nothing more happens in this scene.'}</p></div>`;
  }

  VP.stripMove = function (t, moment, playing) {
    el('playhead').style.left = `${Math.min(t / (scene.duration || 1), 1) * 100}%`;
    el('clock').textContent = `${t.toFixed(2)} / ${scene.duration.toFixed(2)} s · frame ${Math.round(t * scene.fps)} / ${scene.frames - 1}`;
    for (const a of moment.actors) {
      const cell = el('strip-names').querySelector(`[data-state="${a.role}"]`), words = VP.sayState(a.label);
      if (cell && cell.textContent !== words) cell.textContent = words;
    }
    el('play').textContent = playing ? 'Pause' : 'Play';
    sayNow(t, moment);
  };

  VP.stripWire = function (act) {
    const lanes = el('strip-lanes');
    const seek = (e) => { const box = lanes.getBoundingClientRect(); act.seek(Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1) * scene.duration, true); };
    let dragging = false;
    lanes.addEventListener('pointerdown', (e) => {
      const tick = e.target.closest('[data-event]');
      if (tick) { act.seek(scene.events[tick.dataset.event].t, true, true); return; }
      dragging = true; lanes.setPointerCapture(e.pointerId); seek(e);
    });
    lanes.addEventListener('pointermove', (e) => { if (dragging) seek(e); });
    lanes.addEventListener('pointerup', () => { dragging = false; });
    lanes.addEventListener('pointercancel', () => { dragging = false; });
    el('event-list').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-event]');
      if (li && !e.target.closest('a')) act.seek(scene.events[li.dataset.event].t, true, true);
    });
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) act.go(b.dataset.go); });
    el('speed').addEventListener('change', (e) => act.set({ speed: Number(e.target.value) }));
    el('loop').addEventListener('change', (e) => act.set({ loop: e.target.checked }));
    el('stop-at-events').addEventListener('change', (e) => act.set({ stopAtEvents: e.target.checked }));
    document.addEventListener('keydown', (e) => {
      if ((e.target.matches && e.target.matches('input, select, textarea')) || e.metaKey || e.ctrlKey || e.altKey) return;
      const go = { ' ': 'play', ArrowLeft: 'back', ArrowRight: 'forward', '[': 'prev-event', ']': 'next-event', Home: 'start' }[e.key];
      if (go) { e.preventDefault(); act.go(go); }
    });
  };
})(window.VP);
