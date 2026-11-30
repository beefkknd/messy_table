// The map as the way in: the whole junction, every carriageway drawn alike, the tripod's three views to pick from,
// the paths of the chosen view (click one to take that choice), and the scene's vehicles moving on it.
(function (VP) {
  const E = window.PlayerEngine, B = VP.base, svg = VP.svg;
  const map = document.getElementById('map');
  const CONE_M = { A: 168, N: 132, C: 168 };       // how far each cone is drawn; different, so their edges do not lie on each other
  const layer = {};

  function ground() {
    const g = svg('g', {}, map);
    for (const r of B.road) {
      const ring = r.closed ? r.left.concat([r.left[0]]) : r.left.concat(r.right.slice().reverse());
      svg('path', { d: VP.path(ring) + 'Z' + (r.closed ? VP.path(r.right.concat([r.right[0]])) + 'Z' : ''), class: 'tarmac', 'fill-rule': 'evenodd' }, g);
    }
    svg('circle', { cx: B.island.centre[0], cy: B.island.centre[1], r: B.island.radius, class: 'island' }, g);
    for (const r of B.road) {
      const closed = B.no_entry.includes(r.id), pts = r.closed ? r.centre.concat([r.centre[0]]) : r.centre;
      svg('path', { d: VP.path(pts), class: `lane${closed ? ' closed' : ''}` }, g);
      if (closed) continue;
      for (let i = 22; i < r.centre.length - 2; i += 44) {      // an arrowhead every 44 m says which way it runs
        const a = r.centre[i], b = r.centre[i + 1], h = Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180 / Math.PI;
        svg('path', { d: 'M0 -2.6L1.9 1.7L-1.9 1.7Z', class: 'lane-arrow', transform: `translate(${a[0]} ${a[1]}) rotate(${h})` }, g);
      }
    }
    for (const line of Object.values(B.stop_lines)) {
      svg('path', { d: VP.path([line.a, line.b]), class: 'stop-casing' }, g);
      svg('path', { d: VP.path([line.a, line.b]), class: 'stop' }, g);
    }
  }

  function arms() {
    const g = svg('g', {}, map);
    for (const [letter, arm] of Object.entries(B.arms)) {
      const inn = B.road.find((r) => r.arm === letter && r.kind === 'entry'), out = B.road.find((r) => r.arm === letter && r.kind === 'exit');
      const p = inn.centre[Math.max(inn.centre.length - 1 - 40, 0)], q = out.centre[Math.min(40, out.centre.length - 1)];
      const at = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], below = at[1] > B.island.centre[1] + 20, side = at[0] > B.island.centre[0] ? 1 : -1;
      svg('rect', { x: at[0] - 5.5, y: at[1] - 5.5, width: 11, height: 11, rx: 2, class: 'arm-badge' }, g);
      svg('text', { x: at[0], y: at[1], class: 'arm-letter', 'text-anchor': 'middle', dy: '0.36em' }, g).textContent = letter;
      const name = arm.road.split(', ').pop().replace(/^the /, '');
      const wide = Math.abs(at[0] - B.island.centre[0]) > 60;
      svg('text', { x: wide ? at[0] : at[0] + side * 8, y: wide ? at[1] + (below ? 12 : -9) : at[1], class: 'arm-road', 'text-anchor': wide ? 'middle' : side > 0 ? 'start' : 'end', dy: '0.35em' }, g).textContent = name;
      if (B.no_entry.includes(inn.id)) {
        // the owner: nothing comes in at B
        const x = inn.centre[Math.min(6, inn.centre.length - 1)];      // at the outer end, clear of the tripod and the letter
        svg('path', { d: 'M-3 -3L3 3M-3 3L3 -3', class: 'no-entry', transform: `translate(${x[0]} ${x[1]})` }, g);
        svg('text', { x: x[0] - 6, y: x[1] + 2, class: 'no-entry-words', 'text-anchor': 'end' }, g).textContent = 'nothing comes in here';
      }
    }
  }

  function cones() {
    layer.cones = svg('g', {}, map);
    for (const [chunk, spec] of Object.entries(B.chunks)) {
      const v = spec.view, eye = B.tripod.xy, arc = [];
      for (let b = v.pan - v.hfov / 2; b <= v.pan + v.hfov / 2 + 0.01; b += 2) arc.push(VP.along(eye, b, CONE_M[chunk]));
      const g = svg('g', { class: 'cone', 'data-chunk': chunk }, layer.cones);
      svg('path', { d: VP.path([eye, ...arc]) + 'Z' }, g);
      const at = VP.along(eye, v.pan, CONE_M[chunk] - 9);
      svg('text', { x: at[0], y: at[1], 'text-anchor': 'middle', dy: '0.35em' }, g).textContent = `view ${spec.name}`;
      svg('title', {}, g).textContent = `${spec.words}. Click to choose this view.`;
    }
  }

  function tripod() {
    const g = svg('g', { class: 'tripod' }, map), t = B.tripod.xy, star = [];
    for (let i = 0; i < 10; i++) { const u = VP.unit(i * 36), r = i % 2 ? 1.9 : 4.6; star.push([t[0] + u[0] * r, t[1] + u[1] * r]); }
    svg('path', { d: VP.path(star) + 'Z' }, g);
    svg('text', { x: t[0] + 6, y: t[1] + 7 }, g).textContent = 'tripod';
  }

  // The chosen view's paths: mine for each choice, the far-side vehicle's for each kind. The ones in the scene are solid.
  VP.mapRefresh = function (state) {
    for (const g of layer.cones.children) g.classList.toggle('on', g.dataset.chunk === state.chunk);
    layer.cones.appendChild(layer.cones.querySelector('.cone.on'));
    layer.paths.replaceChildren();
    const spec = B.chunks[state.chunk], farKind = state.far.split(' ')[0];
    const draw = (name, cls, on, pick, words) => {
      const g = svg('g', { class: `route ${cls}${on ? ' on' : ''}`, [`data-${pick[0]}`]: pick[1] }, layer.paths);
      svg('path', { d: VP.path(B.paths[name].xy), class: 'line' }, g);
      svg('path', { d: VP.path(B.paths[name].xy), class: 'hit' }, g);
      svg('title', {}, g).textContent = words;
    };
    for (const [kind, name] of Object.entries(spec.paths.far)) {
      draw(name, 'far', farKind === kind, ['far', kind], kind === 'waits' ? `A far-side vehicle that stands at the ${spec.far_waits_at} line, then goes. Click to put it in the scene.` : `A far-side vehicle that leaves by ${spec.far_leaves_by} out. Click to put it in the scene.`);
    }
    for (const [choice, name] of Object.entries(spec.paths.me)) draw(name, 'me', state.choice === choice, ['choice', choice], `My road when I ${choice}. Click to take it.`);
  };

  VP.mapMove = function (moment) {
    const g = layer.cars, there = moment.actors.filter((a) => a.present);
    while (g.children.length < there.length) svg('path', { class: 'car' }, g);
    while (g.children.length > there.length) g.lastChild.remove();
    there.forEach((a, i) => {
      g.children[i].setAttribute('d', VP.path(E.footprint(a.vehicle).map((p) => [p[0].toFixed(2), p[1].toFixed(2)])) + 'Z');
      g.children[i].setAttribute('fill', VP.colour(a.role));
    });
  };

  VP.mapBuild = function (pick) {
    map.setAttribute('viewBox', '-146 -98 284 204');
    ground();
    cones();
    layer.paths = svg('g', {}, map);
    arms();
    layer.cars = svg('g', {}, map);
    tripod();
    map.addEventListener('click', (e) => {
      const hit = e.target.closest('[data-chunk], [data-choice], [data-far]');
      if (!hit) return;
      if (hit.dataset.chunk) pick({ chunk: hit.dataset.chunk });
      else if (hit.dataset.choice) pick({ choice: hit.dataset.choice });
      else pick({ farKind: hit.dataset.far });
    });
  };
})(window.VP);
