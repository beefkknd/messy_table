// Footage from another site (contract.md, "Footage"): looping clips for the cameras and one real truck's shots, each
// with an optional short clip, for the journal. A copy without the folder falls back quietly to the rendered stills.
import { events, subject, cameras } from './sample-journal.js';

const BASE = 'media/sheriffhall/';
// which side of the truck an event's close-up should show, when the shots offer a choice
const WANT = { entered: 'front', plate: 'front', trailer: 'rear', container: 'rear', gate: 'rear', exitlane: 'rear' };
const STILLS = events.filter((e) => e.still).map((e) => e.still);

const state = { clips: [], shots: null, truck: null, film: null, byStill: new Map() };

async function getJson(name) {
  try {
    const r = await fetch(BASE + name, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

function viewScore(want, view) {
  if (!want) return 0;
  if (view === want) return 2;
  return view?.startsWith(want) || view?.endsWith(want) ? 1 : 0;
}

// One shot per event, in time order: an order-keeping match that prefers the side each event names.
export function assignShots(stills, shots) {
  const n = stills.length, m = shots.length;
  if (m < n) return new Map();
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(-Infinity));
  for (let j = 0; j <= m; j++) best[0][j] = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = i; j <= m; j++) {
      const take = best[i - 1][j - 1] + viewScore(WANT[stills[i - 1]], shots[j - 1].view) - Math.abs((j - 1) / Math.max(1, m - 1) - (i - 1) / Math.max(1, n - 1)) * 0.5;
      best[i][j] = Math.max(best[i][j - 1], take);
    }
  }
  const out = new Map();
  for (let i = n, j = m; i > 0; j--) {
    if (best[i][j] !== best[i][j - 1]) {
      out.set(stills[i - 1], shots[j - 1]);
      i--;
    }
  }
  return out;
}

const valid = (x) => x && typeof x.crop === 'string' && typeof x.id === 'string';

export const footageReady = (async () => {
  const [clips, shots] = await Promise.all([getJson('clips.json'), getJson('shots.json')]);
  state.clips = Array.isArray(clips) ? clips.filter((c) => c && typeof c.file === 'string') : [];
  state.film = typeof shots?.truck?.clip === 'string' && shots.truck.clip ? shots.truck.clip : null;
  const list = Array.isArray(shots?.shots) ? shots.shots.filter(valid) : [];
  if (list.length >= STILLS.length) {
    state.shots = list;
    state.truck = shots.truck || null;
    state.byStill = assignShots(STILLS, list);
  }
  return state;
})();

export const clips = () => state.clips;
export const clipUrl = (c, key = 'file') => (c?.[key] ? BASE + c[key] : null);
export const hasShots = () => state.byStill.size > 0;
// An event's replay: the truck's one film (shots.json truck.clip) from the event's moment (its shot's t_s, or 0); without
// it, the clip of the camera the event names (the one the camera wall plays for it: clips go out by camera order);
// null for an operator entry or a copy without footage. Shots' own clips are not used.
export function eventClip(still, cam) {
  if (state.film) {
    const s = still && state.byStill.get(still);
    return { src: BASE + state.film, poster: s ? BASE + s.crop : '', start: Number.isFinite(s?.t_s) ? s.t_s : 0 };
  }
  const k = cameras.findIndex((c) => c.id === cam);
  const c = k >= 0 && state.clips.length ? state.clips[k % state.clips.length] : null;
  return c ? { src: BASE + c.file, poster: c.poster ? BASE + c.poster : '', start: 0 } : null;
}

// Start each replay inserted under `root` at its event's moment; it then loops the whole film.
export function startClips(root) {
  for (const v of root.querySelectorAll('video[data-start]')) {
    const t = +v.dataset.start;
    if (!t) continue;
    const seek = () => (v.currentTime = Math.min(t, Math.max(0, (v.duration || t) - 0.1)));
    if (v.readyState >= 1) seek();
    else v.addEventListener('loadedmetadata', seek, { once: true });
  }
}

// The event's clip as a small looping player, or a clear "no video" mark with the still (or nothing) behind it.
const NOVID = '<svg viewBox="0 0 20 14" aria-hidden="true"><rect x="1" y="2.5" width="12" height="9" rx="1.5"/><path d="M13.5 6 19 3v8l-5.5-3z"/><path d="M1 13 19 1" class="x"/></svg>';
export function clipHtml(still, { opr = false, cam = null } = {}) {
  const c = opr ? null : eventClip(still, cam); // call startClips on the container once inserted
  if (c) return `<figure class="j-clip"><video muted loop playsinline autoplay preload="auto" poster="${c.poster}" src="${c.src}" data-start="${c.start}"></video><figcaption>Replay · real footage from another site, mirrored</figcaption></figure>`;
  const why = opr ? 'Entered by operator' : 'No footage in this copy';
  const bg = still ? `<img src="${closeUp(still)}" alt="">` : '';
  return `<figure class="j-clip none">${bg}<span class="j-novid">${NOVID}<b>No video</b><small>${why}</small></span></figure>`;
}

// The truck close-up for an event: the real shot when present, the rendered crop otherwise.
export function closeUp(still) {
  const s = state.byStill.get(still);
  return s ? BASE + s.crop : `journal/img/${still}-crop.jpg`;
}
// The "where on the site" picture always stays the rendered wide still.
export const siteStill = (still) => `journal/img/${still}-wide.jpg`;
export const closeUpNote = () => (hasShots() ? 'Real footage from another site, mirrored' : 'Simulated camera view');

const cap = (s) => String(s || '').trim().replace(/^./, (c) => c.toUpperCase());
// Subject fields with class, make and colour following the shots' truck, so words and pictures agree.
// shots.json.truck: kind "class (detail, detail)", colour "cab part; trailer part", trailer true or a description.
export function subjectFields() {
  const t = state.truck;
  if (!t || !hasShots()) return subject.fields;
  const [, kind = '', detail = ''] = /^([^(]*)(?:\((.*)\))?/.exec(String(t.kind || ''));
  const cls = typeof t.trailer === 'string' && t.trailer ? `${kind.trim()} with ${t.trailer}` : kind.trim();
  const [cab, ...rest] = String(t.colour || '').split(';');
  return subject.fields.map((f) => {
    if (f.k === 'Vehicle class' && cls) return { ...f, v: cap(cls), sub: detail.split(',').slice(1).join(',').trim() || f.sub };
    if (f.k === 'Make as seen' && detail) return { ...f, v: cap(detail.split(',')[0]), sub: 'as seen in the footage' };
    if (f.k === 'Colour' && cab) return { ...f, v: cap(cab), sub: rest.join(';').trim() };
    return f;
  });
}
