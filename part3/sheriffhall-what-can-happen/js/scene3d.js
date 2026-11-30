// The view from the tripod, drawn as the study's strips draw it: flat ground, carriageways, the island, stop lines,
// and every vehicle as a solid box with a lighter head and a darker tail. The road is painted once per view and size.
(function (VP) {
  const E = window.PlayerEngine, B = VP.base;
  const SKY = '#dfeaf4', GRASS = '#c7d9b5', TARMAC = '#9a9a9a', ISLAND = '#a9c78f', PAINT = '#f4f4f4';
  const FACE_TINT = { front: 0.45, top: 0.25, left: 0, right: 0, back: -0.35 };
  let painted = null;

  const ground = (p) => [p[0], p[1], 0];
  function trace(ctx, f, pts, close) {
    ctx.beginPath();
    pts.forEach((p, i) => { const q = f.px(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
    if (close) ctx.closePath();
  }

  function road(ctx, f, view) {
    ctx.fillStyle = SKY;
    ctx.fillRect(f.x, f.y, f.w, f.h);
    const far = E.project(view, [view.eye[0] + 5000 * Math.sin(view.pan * Math.PI / 180), view.eye[1] - 5000 * Math.cos(view.pan * Math.PI / 180), 0]);
    const horizon = f.px(far)[1];
    ctx.fillStyle = GRASS;
    ctx.fillRect(f.x, horizon, f.w, f.y + f.h - horizon);
    ctx.fillStyle = TARMAC; ctx.strokeStyle = TARMAC; ctx.lineWidth = 0.8;
    for (const r of B.road) {
      const n = r.centre.length, last = r.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const j = (i + 1) % n, quad = E.clipPolygon(view, [r.left[i], r.left[j], r.right[j], r.right[i]].map(ground));
        if (quad) { trace(ctx, f, quad, true); ctx.fill(); ctx.stroke(); }
      }
    }
    const ring = [];
    for (let a = 0; a < 360; a += 5) ring.push([B.island.centre[0] + B.island.radius * Math.sin(a * Math.PI / 180), B.island.centre[1] - B.island.radius * Math.cos(a * Math.PI / 180), 0]);
    const island = E.clipPolygon(view, ring);
    if (island) { ctx.fillStyle = ISLAND; trace(ctx, f, island, true); ctx.fill(); }
    ctx.strokeStyle = PAINT;
    for (const r of B.road) {
      for (const [side, dash, width] of [[r.left, [], 1.3], [r.right, [], 1.3], [r.centre, [7, 7], 1]]) {
        const pts = (r.closed ? side.concat([side[0]]) : side).map(ground);
        ctx.setLineDash(dash); ctx.lineWidth = width;
        for (const run of E.clipLine(view, pts)) { trace(ctx, f, run, false); ctx.stroke(); }
      }
    }
    ctx.setLineDash([]);
    // a stop line: a white bar across the carriageway, half a metre deep
    ctx.fillStyle = '#ffffff';
    for (const line of Object.values(B.stop_lines)) {
      const dx = line.b[0] - line.a[0], dy = line.b[1] - line.a[1], len = Math.hypot(dx, dy), nx = -dy / len * 0.25, ny = dx / len * 0.25;
      const bar = E.clipPolygon(view, [[line.a[0] + nx, line.a[1] + ny, 0], [line.b[0] + nx, line.b[1] + ny, 0], [line.b[0] - nx, line.b[1] - ny, 0], [line.a[0] - nx, line.a[1] - ny, 0]]);
      if (bar) { trace(ctx, f, bar, true); ctx.fill(); }
    }
  }

  function backdrop(view, chunk, w, h) {
    const dpr = window.devicePixelRatio || 1, key = `${chunk}|${w}|${h}|${dpr}`;
    if (painted && painted.key === key) return painted.canvas;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'), f = VP.frame(w, h, view);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip();
    road(ctx, f, view);
    ctx.restore();
    painted = { key, canvas };
    return canvas;
  }

  VP.draw3d = function (ctx, w, h, moment, view, chunk) {
    const f = VP.frame(w, h, view);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(backdrop(view, chunk, w, h), 0, 0, w, h);
    const faces = [];
    for (const a of moment.actors) {
      if (!a.present) continue;
      for (const face of E.shown(view, a.vehicle)) {
        const pts = E.clipPolygon(view, face.pts);
        if (pts) faces.push({ far: face.far, pts, fill: VP.tint(VP.colour(a.role), FACE_TINT[face.name]) });
      }
    }
    faces.sort((p, q) => q.far - p.far);       // far faces first, so near ones are drawn over them
    ctx.save();
    ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip();
    ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgba(20,26,30,.7)'; ctx.lineJoin = 'round';
    for (const face of faces) { ctx.fillStyle = face.fill; trace(ctx, f, face.pts, true); ctx.fill(); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = '#1b2226'; ctx.lineWidth = 1;
    ctx.strokeRect(f.x + 0.5, f.y + 0.5, f.w - 1, f.h - 1);
  };
})(window.VP);
