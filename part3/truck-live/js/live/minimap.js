// The corner radar for the drive: a round map about a fifth of the view's height, the truck's arrow at its centre and the
// map turning so the truck's heading is up. The map itself (land, coast, road, turnouts, the next bend) is drawn north-up
// into an off-screen canvas a few times a second from the generated road; each frame only turns and places it, and the
// same painter draws it into the page's canvas and into the film's frames. Speed, distance and the next bend sit beside
// it as page text. Everything is drawn in absolute world metres, so the render origin's steps never show.
import { rowParams } from './profile.js';
import { LANE } from './road.js';

const REACH = 420; // metres from the centre to the rim
const REDRAW = 0.2; // s
const GOLD = '#e3a72b', INK = '#0d1626', ICE = '#d4f1fd';
const CSS = `
.live-map { position: absolute; left: 18px; bottom: 18px; z-index: 6; display: flex; align-items: flex-end; gap: 10px; pointer-events: none;
  opacity: 0; font-family: var(--font); }
.lm-disc { display: block; }
.lm-read { padding: 8px 12px 9px; background: rgba(13, 22, 38, 0.8); border: 1px solid rgba(143, 217, 246, 0.35); border-radius: 3px; color: #e6ecf5;
  line-height: 1.1; min-width: 96px; margin-bottom: 4px; }
.lm-read b { display: block; font: 600 36px var(--mono); letter-spacing: -0.03em; }
.lm-read small { display: block; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: #9aa7bf; }
.lm-read .lm-mi { margin-top: 7px; font: 500 15px var(--mono); color: ${ICE}; }
.lm-read .lm-bend { margin-top: 4px; font: 600 12px var(--font); letter-spacing: 0.06em; text-transform: uppercase; color: ${GOLD}; min-height: 14px; }`;

export function createMinimap({ road }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const el = document.createElement('div');
  el.className = 'live-map';
  el.innerHTML = `<canvas class="lm-disc"></canvas>
    <div class="lm-read"><b class="lm-v">0</b><small>mph</small><div class="lm-mi">0.00 mi</div><div class="lm-bend"></div></div>`;
  const disc = el.querySelector('.lm-disc'), dg = disc.getContext('2d');
  const vEl = el.querySelector('.lm-v'), miEl = el.querySelector('.lm-mi'), bendEl = el.querySelector('.lm-bend');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const world = document.createElement('canvas'), g = world.getContext('2d');

  let R = 100, M = REACH / R, SIDE = 0; // disc radius (CSS px), metres per px, side of the drawn square
  let since = Infinity, c = null, start = null, shown = false, lastV = -1, lastMi = '', lastBend = null, age = 0, th = 0, dxy = [0, 0], op = 0;
  const fr = {}, P = {}, xyz = [0, 0, 0];
  // world (x, z) -> square px, north (-x) up and east (-z) right, centred on c
  const toPx = (x, z) => [SIDE / 2 - (z - c.z) / M, SIDE / 2 + (x - c.x) / M];

  // a fifth of the view's height, within reason
  function size() {
    const h = el.parentElement?.clientHeight || 1000;
    const r = Math.round(Math.max(80, Math.min(160, h * 0.115)));
    if (r === R && SIDE) return;
    R = r; M = REACH / R; SIDE = Math.ceil(2 * R + 40);
    world.width = world.height = Math.round(SIDE * dpr);
    disc.width = disc.height = Math.round((2 * R + 12) * dpr);
    disc.style.width = disc.style.height = `${2 * R + 12}px`;
    c = null;
  }

  function draw(sT) {
    const W = SIDE;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#123a55';
    g.fillRect(0, 0, W, W);
    const s0 = sT - REACH * 1.6, s1 = sT + REACH * 1.6, step = 8, land = [], coast = [], roadPts = [];
    const [lo, hi] = road.range;
    for (let s = Math.max(lo + 2, s0); s <= Math.min(hi - 2, s1); s += step) {
      road.frame(s, fr);
      rowParams(road, s, P);
      road.placeAt(fr, P.shore, 0, xyz); coast.push(toPx(xyz[0], xyz[2]));
      road.placeAt(fr, -900, 0, xyz); land.push(toPx(xyz[0], xyz[2]));
      roadPts.push([s, toPx(fr.x, fr.z), P.turn, P.pave]);
    }
    const path = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
    // land, warm against the sea; the coastline drawn bright
    path(coast);
    for (let i = land.length - 1; i >= 0; i--) g.lineTo(...land[i]);
    g.closePath();
    g.fillStyle = '#3b3a37';
    g.fill();
    g.strokeStyle = 'rgba(160, 225, 250, 0.9)';
    g.lineWidth = 2;
    path(coast);
    g.stroke();
    // turnouts: a pale patch on the sea side
    for (const [s, , turn, pave] of roadPts) {
      if (turn < 0.3) continue;
      road.frame(s, fr);
      road.placeAt(fr, (LANE + pave) / 2 + 2, 0, xyz);
      const [x, y] = toPx(xyz[0], xyz[2]);
      g.fillStyle = 'rgba(212, 241, 253, 0.35)';
      g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
    }
    // the road: a dark casing and the pavement, dimmer behind the truck
    const iT = Math.max(0, roadPts.findIndex((p) => p[0] >= sT));
    const line = (from, to, w, col) => {
      g.beginPath();
      for (let i = from; i <= to; i++) { const [x, y] = roadPts[i][1]; i === from ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.lineWidth = w; g.strokeStyle = col; g.lineJoin = g.lineCap = 'round'; g.stroke();
    };
    line(0, roadPts.length - 1, 9, INK);
    line(0, iT, 4.5, 'rgba(230, 236, 245, 0.45)');
    line(iT, roadPts.length - 1, 5, '#f1f4f8');
  }

  // the next real bend ahead (tighter than 400 m radius): where, which way, how far
  function nextBend(sT) {
    for (let s = sT + 60; s < sT + REACH * 1.5; s += 10) {
      const k = road.curvature(s);
      if (Math.abs(k) > 1 / 400) return { s, left: k > 0, sharp: Math.abs(k) > 1 / 220 };
    }
    return null;
  }

  // the disc into any 2D context, its centre at (cx, cy) in that context's units (k: context px per CSS px)
  function paintDisc(ctx, cx, cy, k, bend) {
    ctx.save();
    ctx.scale(k, k);
    cx /= k; cy /= k;
    ctx.beginPath(); ctx.arc(cx, cy, R + 4, 0, Math.PI * 2); ctx.fillStyle = 'rgba(13, 22, 38, 0.6)'; ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
    ctx.translate(cx, cy); ctx.rotate(th); ctx.translate(-dxy[0], -dxy[1]);
    ctx.drawImage(world, -SIDE / 2, -SIDE / 2, SIDE, SIDE);
    // the bend's chevron, drawn in the turned map so it sits on the road
    if (bend && c) {
      road.frame(bend.s, fr);
      const side = bend.left ? -1 : 1;
      road.placeAt(fr, side * 30, 0, xyz);
      const [x, y] = toPx(xyz[0], xyz[2]);
      const [ax, ay] = toPx(fr.x, fr.z);
      road.frame(bend.s + 20, fr);
      const [bx, by] = toPx(fr.x, fr.z), l = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / l, uy = (by - ay) / l, sg = bend.left ? 1 : -1;
      const nx = uy * sg, ny = -ux * sg, a = bend.sharp ? 7 : 5.5;
      ctx.translate(x - SIDE / 2, y - SIDE / 2);
      ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.lineCap = ctx.lineJoin = 'round';
      const chev = () => { ctx.beginPath(); ctx.moveTo(-a * ux - a * nx, -a * uy - a * ny); ctx.lineTo(a * 0.7 * nx, a * 0.7 * ny); ctx.lineTo(a * ux - a * nx, a * uy - a * ny); ctx.stroke(); };
      chev();
      ctx.strokeStyle = GOLD; ctx.lineWidth = 3;
      chev();
    }
    ctx.restore();
    // rim, 100 m ring, the truck's arrow, north
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(143, 217, 246, 0.6)'; ctx.beginPath(); ctx.arc(cx, cy, R - 0.75, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.strokeStyle = 'rgba(143, 217, 246, 0.25)'; ctx.beginPath(); ctx.arc(cx, cy, 100 / M, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    const s = R / 70;
    ctx.beginPath(); ctx.moveTo(cx, cy - 12 * s); ctx.lineTo(cx + 8.5 * s, cy + 9 * s); ctx.lineTo(cx, cy + 4.5 * s); ctx.lineTo(cx - 8.5 * s, cy + 9 * s); ctx.closePath();
    ctx.fillStyle = GOLD; ctx.fill(); ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1d1404'; ctx.stroke();
    const nx = cx + Math.sin(th) * (R - 1), ny = cy - Math.cos(th) * (R - 1);
    ctx.beginPath(); ctx.arc(nx, ny, 10, 0, Math.PI * 2); ctx.fillStyle = GOLD; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = INK; ctx.stroke();
    ctx.fillStyle = '#1d1404'; ctx.font = '600 12px "IBM Plex Mono", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', nx, ny + 0.5);
    ctx.restore();
  }

  let bend = null;
  // the map drawn into a 2D context at scale k (CSS px -> canvas px), for the film (the page shows the DOM itself)
  function paint(g2, k) {
    if (!shown || op <= 0) return;
    const H = g2.canvas.height / k, cx = 18 + 6 + R, cy = H - 18 - 6 - R;
    g2.save();
    g2.globalAlpha = op;
    paintDisc(g2, cx * k, cy * k, k, bend);
    g2.scale(k, k);
    const read = el.querySelector('.lm-read'), rw = read.offsetWidth || 110, rh = read.offsetHeight || 96, rx = 18 + 2 * R + 12 + 10, ry = H - 18 - 4 - rh;
    g2.fillStyle = 'rgba(13, 22, 38, 0.8)'; g2.fillRect(rx, ry, rw, rh); g2.strokeStyle = 'rgba(143, 217, 246, 0.35)'; g2.lineWidth = 1; g2.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
    g2.textAlign = 'left'; g2.textBaseline = 'alphabetic';
    g2.fillStyle = '#e6ecf5'; g2.font = '600 36px "IBM Plex Mono", monospace'; g2.fillText(vEl.textContent, rx + 12, ry + 40);
    g2.fillStyle = '#9aa7bf'; g2.font = '600 11px "IBM Plex Sans", sans-serif'; g2.fillText('MPH', rx + 12, ry + 55);
    g2.fillStyle = ICE; g2.font = '500 15px "IBM Plex Mono", monospace'; g2.fillText(miEl.textContent, rx + 12, ry + 77);
    g2.fillStyle = GOLD; g2.font = '600 12px "IBM Plex Sans", sans-serif'; g2.fillText(bendEl.textContent.toUpperCase(), rx + 12, ry + 94);
    g2.restore();
  }

  return {
    el, paint,
    // from: the arc length the distance counts from (the lab's mark for the breakout)
    show(on, from = null) {
      shown = on;
      el.style.opacity = op = 0;
      start = from;
      since = Infinity;
      age = 0;
      if (on) requestAnimationFrame(size);
    },
    // each frame of the drive: turn and place the drawn map, redraw it now and then, the readout when it changes
    update(drv, origin, dt) {
      if (!shown) return;
      if (!SIDE) size();
      age += dt;
      op = Math.min(1, age / 0.9) ** 2; // fades in over the first second of the drive
      el.style.opacity = op;
      const st = drv.st, wx = st.K.x, wz = st.K.z;
      start ??= st.s;
      since += dt;
      if (!c || since >= REDRAW || Math.hypot(wx - c.x, wz - c.z) / M > 14) {
        c = { x: wx, z: wz };
        draw(st.s);
        bend = nextBend(st.s);
        since = 0;
      }
      dxy = [-(wz - c.z) / M, (wx - c.x) / M];
      th = st.psiT - Math.PI;
      dg.setTransform(1, 0, 0, 1, 0, 0);
      dg.clearRect(0, 0, disc.width, disc.height);
      paintDisc(dg, disc.width / 2, disc.height / 2, dpr, bend);
      const v = Math.round(st.v * 2.23694), mi = ((st.s - start) * 0.000621371).toFixed(2);
      if (v !== lastV) { vEl.textContent = v; lastV = v; }
      if (mi !== lastMi) { miEl.textContent = `${mi} mi`; lastMi = mi; }
      const b = bend ? `${bend.sharp ? 'Sharp ' : ''}${bend.left ? 'left' : 'right'} · ${Math.max(0, Math.round((bend.s - st.s) / 10) * 10)} m` : 'Straight';
      if (b !== lastBend) { bendEl.textContent = b; lastBend = b; }
    },
  };
}
