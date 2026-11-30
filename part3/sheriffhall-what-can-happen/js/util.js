// Shared by the page's scripts: one namespace, small helpers, and the words used for states and decisions.
// The svg and path helpers are copied from the map page (viewstudy-map-2026-11-27/js/svg.js); nothing is loaded from that folder.
window.VP = { base: window.PLAYER_BASE };
(function (VP) {
  const NS = 'http://www.w3.org/2000/svg';
  VP.svg = function (tag, attrs, parent) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  };
  VP.esc = (value) => String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  VP.path = (pts) => 'M' + pts.map((p) => p[0] + ' ' + p[1]).join('L');
  VP.unit = (bearing) => { const r = bearing * Math.PI / 180; return [Math.sin(r), -Math.cos(r)]; };
  VP.along = (xy, bearing, metres) => { const u = VP.unit(bearing); return [xy[0] + u[0] * metres, xy[1] + u[1] * metres]; };

  // a colour moved toward white (amount > 0) or black (amount < 0), as the study's strips tint a vehicle's faces
  VP.tint = function (hex, amount) {
    const n = parseInt(hex.slice(1), 16), rgb = [n >> 16, (n >> 8) & 255, n & 255];
    const out = rgb.map((c) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount)));
    return `rgb(${out[0]},${out[1]},${out[2]})`;
  };
  VP.colour = (role) => VP.base.role_colour[role];
  VP.sizeWord = (size) => (size === 'L' ? 'big' : 'small');

  // a state label of the grid ("part head", "shared left cut") in plain words
  VP.sayState = function (label) {
    const words = label.split(' '), cut = words[words.length - 1] === 'cut', what = words[0], who = words[1];
    const said = {
      whole: 'whole', hidden: 'hidden', out: 'out of the picture', small: 'too small to box', gone: 'gone',
      part: `part hidden, ${who === 'both' ? 'both ends show' : `${who} shows`}`, shared: `shares a box with ${who}`, inside: `inside ${who}'s box`,
    }[what] || label;
    return said + (cut ? ', cut by the edge' : '');
  };
  // the same in a word or two, for the label on a box
  VP.shortState = function (label) {
    const words = label.split(' '), cut = words[words.length - 1] === 'cut', what = words[0], who = words[1];
    const said = { part: who === 'both' ? 'part' : `part, ${who} shows`, shared: `shared with ${who}`, inside: `inside ${who}`, small: 'too small' }[what] || what;
    return said + (cut ? ', cut' : '');
  };
  // how a state is drawn in the box view: its own box, a doubtful box, or nothing
  VP.boxKind = (state) => (state === 'whole' || state === 'part' ? 'own' : state === 'small' || state === 'shared' || state === 'inside' ? 'doubtful' : 'none');

  VP.DECISION = { 1: 'create', 2: 'end', 3: 'same', 4: 'cannot be same' };
  VP.decisionChips = (feeds) => feeds.map((n) => `<a class="dec d${n}" href="${VP.esc(VP.base.study.page)}#d${n}" target="_blank" rel="noopener" title="${VP.esc(VP.base.events.decisions[n])}: its rows in the tables">${n} ${VP.DECISION[n]}</a>`).join('');
  // the tables have no anchor per event; the event's own words find its row
  VP.eventLink = (name) => `${VP.base.study.page}#:~:text=${encodeURIComponent(name)}`;

  VP.sceneId = (s) => `${s.chunk}.${s.choice}.${s.motion}.me${s.me}.${s.cross}.${s.far.replace(' ', '')}`;

  // a canvas kept as sharp as the screen and as large as its figure; draw(ctx, width, height) in CSS pixels
  VP.canvas = function (figure, draw) {
    const canvas = figure.querySelector('canvas'), ctx = canvas.getContext('2d');
    const size = { w: 0, h: 0 };
    const fit = () => {
      const box = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      if (!box.width || !box.height) return;
      size.w = box.width; size.h = box.height;
      canvas.width = Math.round(box.width * dpr); canvas.height = Math.round(box.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      VP.invalidate && VP.invalidate(true);
    };
    new ResizeObserver(fit).observe(canvas);
    return { ctx, size, canvas, paint: (...args) => { if (size.w) draw(ctx, size.w, size.h, ...args); } };
  };

  // the 16:9 picture set in the middle of a cell: {x, y, w, h} and picture coordinates -> pixels
  VP.frame = function (w, h, view, pad) {
    const aspect = 1 / view.halfHeight, room = pad === undefined ? 0 : pad;
    const fw = Math.min(w - 2 * room, (h - 2 * room) * aspect), fh = fw / aspect, x = (w - fw) / 2, y = (h - fh) / 2;
    return { x, y, w: fw, h: fh, px: (p) => [x + (p[0] + 1) / 2 * fw, y + (view.halfHeight - p[1]) / (2 * view.halfHeight) * fh] };
  };
})(window.VP);
