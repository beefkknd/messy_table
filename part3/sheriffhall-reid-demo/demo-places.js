'use strict';
// Published copy: the owner's saved map places are frozen in saved-places.json. Read-only: nothing is ever sent.
DEMO.places = (() => {
const KEY = /^pos:(\d+):(\d+)$/;
const isXY = xy => Array.isArray(xy) && xy.length === 2 && xy.every(Number.isFinite);
const keyOf = (id, frame) => `pos:${id}:${frame}`;
let frozen = null;
async function load(shot) {
  if (!frozen) frozen = await fetch('saved-places.json').then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  const items = frozen[shot] || {};
  return new Map(Object.entries(items).filter(([k, v]) => KEY.test(k) && v && isXY(v.xy)).map(([k, v]) => [k, { xy: v.xy }]));
}
async function save(shot, round, saved, pending) {
  return { saved, pending, done: 0, total: pending.size, error: 'this published copy is read-only' };
}
function byTrack(saved, pending, tracks) {
  const out = new Map();
  for (const [key, place] of saved) {
    const m = KEY.exec(key), id = +m[1], frame = +m[2], t = tracks.get(id);
    if (!t || !t.placed || frame < t.first || frame > t.last) continue;
    out.set(id, [...(out.get(id) || []), { frame, xy: place.xy, key, unsaved: false }].sort((a, b) => a.frame - b.frame));
  }
  return out;
}
const dropped = pending => pending, removed = (saved, pending) => pending;
return { load, save, byTrack, dropped, removed, keyOf, readOnly: true };
})();
