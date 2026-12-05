// Local-only footage from another site (contract.md, "Footage"): looping clips for the cameras and one real truck's
// shots for the journal close-ups. The folder is missing from the public copy; everything here falls back quietly.
import { events, subject } from './sample-journal.js';

const BASE = 'media/sheriffhall/';
// which side of the truck an event's close-up should show, when the shots offer a choice
const WANT = { entered: 'front', plate: 'front', trailer: 'rear', container: 'rear', gate: 'rear', exitlane: 'rear' };
const STILLS = events.filter((e) => e.still).map((e) => e.still);

const state = { clips: [], shots: null, truck: null, byStill: new Map() };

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
