// Choosing the scene: his five cases first, then the view, me, my choice, my motion, the cross round me, the far side.
(function (VP) {
  const B = VP.base, esc = VP.esc;
  const el = (id) => document.getElementById(id);
  const NEXT = { '-': 'S', S: 'L', L: '-' };
  const PLACE = ['ahead', 'behind', 'left', 'right'];     // the order of the four letters in a scene's cross
  const seg = (id, items) => { el(id).innerHTML = items.map(([value, words, title]) => `<button data-value="${esc(value)}" title="${esc(title || '')}">${esc(words)}</button>`).join(''); };

  function words(state) {
    const spec = B.chunks[state.chunk], cross = PLACE.map((p, i) => (state.cross[i] === '-' ? '' : `${VP.sizeWord(state.cross[i])} ${p}`)).filter(Boolean);
    const far = state.far === 'none' ? '' : state.far.startsWith('waits') ? `a ${VP.sizeWord(state.far.slice(-1))} far-side vehicle stands at the ${spec.far_waits_at} line, then goes`
      : `a ${VP.sizeWord(state.far.slice(-1))} far-side vehicle leaves by ${spec.far_leaves_by} out`;
    const id = VP.sceneId(state), named = B.named[id];
    return `<b>${esc(spec.words.replace(/^camera /, 'Camera '))}.</b> Me ${VP.sizeWord(state.me)}, I ${state.choice}${state.motion === 'stands' ? `, standing at the ${esc(spec.my_stop_line)} line first` : ''}.
      ${cross.length ? `Round me: ${esc(cross.join(', '))}.` : 'Nobody round me.'} ${far ? `${esc(far[0].toUpperCase() + far.slice(1))}.` : ''}
      <span class="id">${esc(id)} · one of ${B.study.scenes.toLocaleString('en-GB')}${named ? ` · <a href="${esc(B.study.folder + named.strip)}" target="_blank" rel="noopener">its film strip</a>` : ''}</span>`;
  }

  VP.controlsRefresh = function (state) {
    const spec = B.chunks[state.chunk], on = (id, value) => { for (const b of el(id).children) b.classList.toggle('on', b.dataset.value === value); };
    on('pick-chunk', state.chunk); on('pick-me', state.me); on('pick-choice', state.choice); on('pick-motion', state.motion);
    on('pick-far', state.far.split(' ')[0]); on('pick-far-size', state.far === 'none' ? '' : state.far.slice(-1));
    for (const b of el('pick-choice').children) {
      b.disabled = !spec.offers[b.dataset.value];
      b.title = b.disabled ? `In the view ${spec.name} I only drive through.` : '';
    }
    for (const b of el('pick-motion').children) {
      b.disabled = !spec.offers[state.choice].includes(b.dataset.value);
      b.title = b.disabled ? 'This road leaves before my stop line, so I cannot stand at it.' : b.dataset.value === 'stands' ? `I stand at the ${spec.my_stop_line} line for ${B.settings.wait_s} s, then go.` : '';
    }
    for (const b of el('pick-far-size').children) b.disabled = state.far === 'none';
    for (const b of el('presets').children) {
      const p = B.presets[b.dataset.preset], fits = p.chunks.includes(state.chunk);
      b.disabled = !fits;
      b.title = fits ? '' : `Nobody leaves in the view ${spec.name}.`;
      b.classList.toggle('on', fits && ['choice', 'motion', 'me', 'cross', 'far'].every((k) => p[k] === state[k]));
    }
    for (const cell of el('cross').querySelectorAll('[data-place]')) {
      const who = cell.dataset.place, size = who === 'me' ? state.me : state.cross[PLACE.indexOf(who)];
      cell.className = `place ${who} ${size === '-' ? 'empty' : size === 'L' ? 'big' : 'small'}`;
      cell.title = who === 'me' ? `Me: ${VP.sizeWord(size)}. Click to change.` : `${who}: ${size === '-' ? 'empty' : VP.sizeWord(size)}. Click to change.`;
    }
    el('scene-line').innerHTML = words(state);
  };

  VP.controlsBuild = function (pick, getState) {
    el('presets').innerHTML = B.presets.map((p, i) => `<button data-preset="${i}"><b>${p.n}</b> ${esc(p.label)}</button>`).join('');
    seg('pick-chunk', Object.entries(B.chunks).map(([c, v]) => [c, v.name, v.words]));
    seg('pick-me', [['S', 'small'], ['L', 'big']]);
    seg('pick-choice', [['continue', 'continue'], ['exit', 'exit']]);
    seg('pick-motion', [['through', 'drive through'], ['stands', 'stand, then go']]);
    seg('pick-far', [['none', 'none'], ['waits', 'waits to join'], ['leaves', 'leaves by the exit']]);
    seg('pick-far-size', [['S', 'small'], ['L', 'big']]);
    el('cross').innerHTML = ['ahead', 'left', 'me', 'right', 'behind'].map((p) => `<button class="place" data-place="${p}" style="--c:${VP.colour(p)}"><i></i><span>${p}</span></button>`).join('');
    const wire = (id, change) => el(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) pick(change(b.dataset.value)); });
    wire('pick-chunk', (v) => ({ chunk: v }));
    wire('pick-me', (v) => ({ me: v }));
    wire('pick-choice', (v) => ({ choice: v }));
    wire('pick-motion', (v) => ({ motion: v }));
    wire('pick-far', (v) => ({ farKind: v }));
    wire('pick-far-size', (v) => ({ farSize: v }));
    el('presets').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const p = B.presets[b.dataset.preset];
      pick({ choice: p.choice, motion: p.motion, me: p.me, cross: p.cross, far: p.far }, true);
    });
    el('cross').addEventListener('click', (e) => {
      const b = e.target.closest('[data-place]');
      if (!b) return;
      const state = getState(), who = b.dataset.place;
      if (who === 'me') { pick({ me: state.me === 'S' ? 'L' : 'S' }); return; }
      const i = PLACE.indexOf(who);
      pick({ cross: state.cross.slice(0, i) + NEXT[state.cross[i]] + state.cross.slice(i + 1) });
    });
  };
})(window.VP);
