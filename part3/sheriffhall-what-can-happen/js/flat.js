// The two flat views under the 3D one: the camera's picture as boxes only (the 2D bug's world), and the plan from above.
(function (VP) {
  const E = window.PlayerEngine, B = VP.base;
  const INK = '#1b2226', SOFT = '#5b666c';
  let planPaint = null;

  // ---- the boxes ----------------------------------------------------------------------------------------------
  // marks: role -> {kind: 'now' | 'gone', box} for vehicles an event has just happened to
  VP.drawBoxes = function (ctx, w, h, moment, view, marks) {
    const f = VP.frame(w, h, view);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fafaf8';
    ctx.fillRect(f.x, f.y, f.w, f.h);
    const rect = (box) => { const a = f.px([box[0], box[3]]), b = f.px([box[1], box[2]]); return [a[0], a[1], b[0] - a[0], b[1] - a[1]]; };
    ctx.save();
    ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip();
    ctx.font = '600 11px "Avenir Next", "Segoe UI", "Helvetica Neue", sans-serif';
    ctx.textBaseline = 'bottom';
    const taken = [], unseen = [];
    // where a box was just before it went: the place a track ends
    for (const [role, mark] of Object.entries(marks || {})) {
      if (mark.kind !== 'gone' || !mark.box) continue;
      const r = rect(mark.box);
      ctx.setLineDash([2, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = VP.colour(role); ctx.globalAlpha = 0.55;
      ctx.strokeRect(...r);
      ctx.beginPath(); ctx.moveTo(r[0], r[1]); ctx.lineTo(r[0] + r[2], r[1] + r[3]); ctx.moveTo(r[0] + r[2], r[1]); ctx.lineTo(r[0], r[1] + r[3]); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const drawn = moment.actors.filter((a) => a.box && VP.boxKind(a.state) !== 'none')
      .sort((p, q) => (q.box[1] - q.box[0]) * (q.box[3] - q.box[2]) - (p.box[1] - p.box[0]) * (p.box[3] - p.box[2]));
    for (const a of drawn) {
      const r = rect(a.box), own = VP.boxKind(a.state) === 'own', colour = VP.colour(a.role);
      if (marks && marks[a.role] && marks[a.role].kind === 'now') {
        ctx.setLineDash([]); ctx.lineWidth = 7; ctx.strokeStyle = colour; ctx.globalAlpha = 0.22;
        ctx.strokeRect(r[0] - 3, r[1] - 3, r[2] + 6, r[3] + 6);
        ctx.globalAlpha = 1;
      }
      ctx.setLineDash(own ? [] : [3, 3]); ctx.lineWidth = own ? 2 : 1.6; ctx.strokeStyle = colour;
      ctx.strokeRect(...r);
      // the name sits just above its box; where names crowd, the next free line above or below it
      const words = `${a.role}: ${VP.shortState(a.label)}`, tw = ctx.measureText(words).width;
      const x = Math.min(Math.max(r[0], f.x + 3), f.x + f.w - tw - 3), free = (y) => y >= f.y + 28 && y <= f.y + f.h - 20 && !taken.some((t) => x < t[0] + t[2] + 4 && x + tw + 4 > t[0] && Math.abs(y - t[1]) < 13);
      let y = r[1] - 3;
      for (let k = 0; k < 12 && !free(y); k++) y = k % 2 ? r[1] - 3 - 13 * ((k + 1) / 2) : r[1] + r[3] + 14 + 13 * (k / 2);
      taken.push([x, y, tw]);
      ctx.fillStyle = colour;
      ctx.fillText(words, x, y);
    }
    for (const a of moment.actors) if (a.present && VP.boxKind(a.state) === 'none') unseen.push(`${a.role}: ${VP.sayState(a.label)}`);
    ctx.setLineDash([]);
    ctx.fillStyle = SOFT;
    ctx.font = '500 11px "Avenir Next", "Segoe UI", "Helvetica Neue", sans-serif';
    ctx.fillText(unseen.length ? `no box: ${unseen.join(' · ')}` : '', f.x + 6, f.y + f.h - 5);
    ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = 1;
    ctx.strokeRect(f.x + 0.5, f.y + 0.5, f.w - 1, f.h - 1);
  };

  // ---- the plan -----------------------------------------------------------------------------------------------
  // The stretch of road in play: my roads in this view (both choices, so the frame holds when I change my mind), the
  // far-side road when the scene has one, and the tripod; with a margin.
  function extent(chunk, far) {
    const pts = [B.tripod.xy], spec = B.chunks[chunk].paths;
    for (const name of Object.values(spec.me).concat(far ? [spec.far[far]] : [])) pts.push(...B.paths[name].xy);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, halfW: (x1 - x0) / 2 + 8, halfH: (y1 - y0) / 2 + 8 };
  }
  function fit(chunk, far, w, h) {
    const e = extent(chunk, far), k = Math.min(w / (2 * e.halfW), h / (2 * e.halfH));
    return { k, to: (p) => [w / 2 + (p[0] - e.cx) * k, h / 2 + (p[1] - e.cy) * k] };
  }
  function trace(ctx, to, pts, close) {
    ctx.beginPath();
    pts.forEach((p, i) => { const q = to(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
    if (close) ctx.closePath();
  }

  function planBackdrop(chunk, far, view, w, h) {
    const dpr = window.devicePixelRatio || 1, key = `${chunk}|${far}|${w}|${h}|${dpr}`;
    if (planPaint && planPaint.key === key) return planPaint.canvas;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'), { k, to } = fit(chunk, far, w, h);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#eef0ec';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d5d9d8';
    for (const r of B.road) {
      const ring = r.closed ? r.left.concat([r.left[0]], [r.right[0]], r.right.slice().reverse()) : r.left.concat(r.right.slice().reverse());
      trace(ctx, to, ring, true); ctx.fill('nonzero');
    }
    ctx.fillStyle = '#cfe0c3';
    ctx.beginPath(); const c = to(B.island.centre); ctx.arc(c[0], c[1], B.island.radius * k, 0, 2 * Math.PI); ctx.fill();
    // what the camera takes in: the two edges of its picture
    const eye = B.tripod.xy, edges = [view.pan - view.hfov / 2, view.pan + view.hfov / 2].map((b) => VP.along(eye, b, 400));
    ctx.fillStyle = 'rgba(27,34,38,.055)';
    trace(ctx, to, [eye, edges[0], edges[1]], true); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    for (const edge of edges) { trace(ctx, to, [eye, edge], false); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.5, 0.5 * k);
    for (const line of Object.values(B.stop_lines)) { trace(ctx, to, [line.a, line.b], false); ctx.stroke(); }
    // the tripod
    const t = to(eye);
    ctx.fillStyle = '#000'; ctx.beginPath();
    for (let i = 0; i < 10; i++) { const u = VP.unit(i * 36), r = i % 2 ? 3.2 : 7.5; ctx.lineTo(t[0] + u[0] * r, t[1] + u[1] * r); }
    ctx.closePath(); ctx.fill();
    planPaint = { key, canvas };
    return canvas;
  }

  VP.drawPlan = function (ctx, w, h, moment, view, chunk, scene) {
    ctx.clearRect(0, 0, w, h);
    const farActor = scene.cast.find((a) => a.role === 'far'), far = farActor ? farActor.pathName.split('.')[2] : '';
    ctx.drawImage(planBackdrop(chunk, far, view, w, h), 0, 0, w, h);
    const { to } = fit(chunk, far, w, h);
    // the lines this scene's vehicles drive
    ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
    for (const name of new Set(scene.cast.map((a) => a.pathName))) {
      ctx.strokeStyle = name.includes('.far.') ? 'rgba(60,60,60,.75)' : 'rgba(0,80,130,.8)';
      trace(ctx, to, B.paths[name].xy, false); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const a of moment.actors) {
      if (!a.present) continue;
      const foot = E.footprint(a.vehicle), colour = VP.colour(a.role);
      ctx.fillStyle = colour; trace(ctx, to, foot, true); ctx.fill();
      // the head quarter is lighter, as the head face is in the 3D view
      const mid = (p, q) => [p[0] + (q[0] - p[0]) * 0.28, p[1] + (q[1] - p[1]) * 0.28];
      ctx.fillStyle = VP.tint(colour, 0.5); trace(ctx, to, [foot[0], foot[1], mid(foot[1], foot[2]), mid(foot[0], foot[3])], true); ctx.fill();
      ctx.strokeStyle = 'rgba(20,26,30,.8)'; ctx.lineWidth = 0.8; trace(ctx, to, foot, true); ctx.stroke();
    }
  };
})(window.VP);
