'use strict';
// SVG markup for the two views. Pure: each function takes what to show and returns a string.
// k is always "view units per screen pixel", so strokes and type keep their size on screen.
DEMO.draw = (() => {
const CLIP_W = 960, CLIP_H = 540, CONE_REACH = 170, RAD = Math.PI / 180, INK = '#10201e';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const n2 = v => +v.toFixed(2);
const turn = (a, b) => ((b - a + 540) % 360) - 180;
const overlaps = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
const freeSpot = (spots, taken) => spots.find(s => !taken.some(t => overlaps(s, t))) || spots[0];
const fade = (id, active, dim) => (active == null || id === active ? 1 : dim);

// The boxes of this frame over the video, largest first so a small box inside a large one stays reachable.
function boxes({ tracks, abs, active, k }) {
  const font = 11.5 * k, h = font * 1.4;
  const seen = tracks.filter(t => abs >= t.first && abs <= t.last && t.box[abs - t.first])
    .map(t => ({ t, b: t.box[abs - t.first] }))
    .sort((p, q) => (q.b[2] - q.b[0]) * (q.b[3] - q.b[1]) - (p.b[2] - p.b[0]) * (p.b[3] - p.b[1]));
  const taken = [];
  return seen.map(({ t, b: [x1, y1, x2, y2] }) => {
    const hot = t.id === active, w = font * (0.62 * String(t.id).length + 1.5);
    const spot = freeSpot([[x1, y1 - h], [x1, y2], [x2 - w, y1 - h], [x2 - w, y2], [x1, y1]].map(([x, y]) => [clamp(x, 0, CLIP_W - w), clamp(y, 0, CLIP_H - h), w, h]), taken);
    taken.push(spot);
    const frame = (stroke, width, extra) => `<rect x="${n2(x1)}" y="${n2(y1)}" width="${n2(x2 - x1)}" height="${n2(y2 - y1)}" fill="none" stroke="${stroke}" stroke-width="${n2(width * k)}"${extra}/>`;
    return `<g data-id="${t.id}" opacity="${fade(t.id, active, 0.3)}">${frame('#000', hot ? 5.5 : 3.6, ' stroke-opacity=".5" pointer-events="all"')}${frame(t.colour, hot ? 3.5 : 2, '')}` +
      `<rect x="${n2(spot[0])}" y="${n2(spot[1])}" width="${n2(w)}" height="${n2(h)}" rx="${n2(2 * k)}" fill="${t.colour}" stroke="#000" stroke-opacity=".5" stroke-width="${n2(0.8 * k)}"/>` +
      `<text x="${n2(spot[0] + w / 2)}" y="${n2(spot[1] + h * 0.74)}" font-size="${n2(font)}" font-weight="700" fill="#fff" text-anchor="middle" pointer-events="none">#${t.id}</text></g>`;
  }).join('');
}

function cameraAt(views, abs) {   // sparse list sorted by frame: straight between entries, held at the ends
  if (!views || !views.length) return null;
  const pick = v => ({ looking: v.looking_deg, fov: v.field_of_view_deg });
  if (abs <= views[0].frame) return pick(views[0]);
  const i = views.findIndex(v => v.frame >= abs);
  if (i < 0) return pick(views[views.length - 1]);
  const a = views[i - 1], b = views[i], t = (abs - a.frame) / (b.frame - a.frame);
  return { looking: a.looking_deg + turn(a.looking_deg, b.looking_deg) * t, fov: a.field_of_view_deg + (b.field_of_view_deg - a.field_of_view_deg) * t };
}

function camera({ camera: cam, abs, k }) {
  const [cx, cy] = cam.xy, c = cameraAt(cam.view, abs);
  const ray = deg => `${n2(cx + CONE_REACH * Math.sin(deg * RAD))} ${n2(cy - CONE_REACH * Math.cos(deg * RAD))}`;
  const cone = c ? `<path id="cone" data-looking="${c.looking.toFixed(3)}" data-fov="${c.fov.toFixed(3)}" d="M${cx} ${cy}L${ray(c.looking - c.fov / 2)}L${ray(c.looking + c.fov / 2)}Z" fill="url(#coneFill)" stroke="#0f5b52" stroke-opacity=".45" stroke-width="${n2(k)}" pointer-events="none"/>` : '';
  return `${cone}<circle cx="${cx}" cy="${cy}" r="${n2(5.5 * k)}" fill="#0f5b52" stroke="#fff" stroke-width="${n2(1.6 * k)}"><title>camera</title></circle>` +
    `<text x="${n2(cx + 10 * k)}" y="${n2(cy + 4 * k)}" font-size="${n2(11 * k)}" font-weight="600" fill="#0f5b52" paint-order="stroke" stroke="#fff" stroke-width="${n2(3 * k)}" pointer-events="none">camera</text>`;
}

const line = (t, points, width, opacity, k) => `<polyline data-id="${t.id}" points="${points}" fill="none" stroke="${t.colour}" stroke-width="${n2(width * k)}" stroke-opacity="${opacity}" stroke-linecap="round" stroke-linejoin="round"/>`;

// Every track's whole path, faint: drawn once per change, not per frame.
function mapStatic({ tracks, active, which, all, k }) {
  if (!all) return '';
  return tracks.filter(t => t.placed).map(t => line(t, t.line[which].join(' '), t.id === active ? 2.6 : 1.5, t.id === active ? 1 : fade(t.id, active, 0.25) * 0.7, k)).join('');
}

// The camera, then for each placed track now on screen: its path so far, and its footprint to scale.
function mapLive({ tracks, camera: cam, abs, active, which, full, k }) {
  const now = tracks.filter(t => t.placed && abs >= t.first && abs <= t.last).map(t => {
    const i = abs - t.first, p = t[which], a = (p.h[i] - 90) * RAD, { length: L, width: W } = t.size;
    const ex = (Math.abs(Math.cos(a)) * L + Math.abs(Math.sin(a)) * W) / 2, ey = (Math.abs(Math.sin(a)) * L + Math.abs(Math.cos(a)) * W) / 2;
    return { t, i, p, x: p.x[i], y: p.y[i], h: p.h[i], ex, ey };
  });
  const font = 11.5 * k, th = font * 1.2, gap = 3 * k, taken = now.map(m => [m.x - m.ex, m.y - m.ey, 2 * m.ex, 2 * m.ey]);
  let trails = '', marks = '';
  for (const { t, i, p, x, y, h, ex, ey } of now) {
    const hot = t.id === active, o = fade(t.id, active, 0.2), { length: L, width: W } = t.size, nose = Math.min(L * 0.3, W);
    const tw = font * (0.6 * String(t.id).length + 1.1);
    const spot = freeSpot([[x - tw / 2, y + ey + gap], [x - tw / 2, y - ey - gap - th], [x + ex + gap, y - th / 2], [x - ex - gap - tw, y - th / 2]].map(([sx, sy]) => [sx, sy, tw, th]), taken);
    taken.push(spot);
    trails += `<g opacity="${o}">${full ? line(t, t.line[which].join(' '), 1.2, 0.4, k) : ''}${line(t, t.line[which].slice(0, i + 1).join(' '), hot ? 3.4 : 2.2, 1, k)}</g>`;
    // The owner's own points on this track: amber until saved.
    trails += t.keys.map(kf => `<circle data-id="${t.id}" data-keyframe="${kf.frame}" cx="${n2(p.x[kf.frame - t.first])}" cy="${n2(p.y[kf.frame - t.first])}" r="${n2(4.5 * k)}" fill="${kf.unsaved ? '#ffb000' : '#fff'}" stroke="${INK}" stroke-width="${n2(1.5 * k)}" opacity="${o}"><title>your place${kf.unsaved ? ' (unsaved)' : ''}: click to go to its frame</title></circle>`).join('');
    const seen = !!t.box[i];   // hollow while the track has no box in this frame: the place is filled in
    marks += `<g data-id="${t.id}" data-x="${x}" data-y="${y}" data-h="${h}" data-seen="${seen}" opacity="${o}"><title>#${t.id} ${t.cls}${seen ? '' : ': no box in this frame, place filled in'}</title>` +
      `<g transform="translate(${n2(x)} ${n2(y)}) rotate(${n2(h - 90)})"><rect x="${n2(-L / 2 - 5 * k)}" y="${n2(-W / 2 - 5 * k)}" width="${n2(L + 10 * k)}" height="${n2(W + 10 * k)}" fill="none" pointer-events="all"/>` +
      `<rect x="${-L / 2}" y="${-W / 2}" width="${L}" height="${W}" rx="${Math.min(0.5, W / 5)}" fill="${seen ? t.colour : '#fff'}" stroke="${seen ? INK : t.colour}" stroke-width="${n2((hot ? 2.2 : 1.2) * k)}"/>` +
      `<path d="M${L / 2} 0L${L / 2 - nose} ${-W / 2}V${W / 2}Z" fill="${seen ? '#fff' : t.colour}"/></g>` +
      `<text x="${n2(spot[0] + tw / 2)}" y="${n2(spot[1] + th * 0.8)}" font-size="${n2(font)}" font-weight="700" fill="${INK}" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="${n2(3 * k)}" pointer-events="none">#${t.id}</text></g>`;
  }
  return camera({ camera: cam, abs, k }) + trails + marks;
}

return { boxes, mapStatic, mapLive, cameraAt };
})();
