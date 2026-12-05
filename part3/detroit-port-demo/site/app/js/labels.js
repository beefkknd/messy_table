// The user's labels: kept in browser storage as a convenience; Export writes labels.json (the record), Import reads one back.
export const KINDS = ['camera', 'light-pole', 'lane', 'booth', 'building', 'sign', 'place', 'note'];
export const FRAME = 'metres, origin = meta.origin, x east, y north, z up';

const num = (v, d) => (Number.isFinite(+v) ? +v : d);

function cameraOf(c) {
  if (!c) return null;
  return {
    height_m: num(c.height_m, 9),
    heading_deg: +((((num(c.heading_deg, 0) % 360) + 360) % 360).toFixed(1)),
    tilt_deg: Math.min(90, Math.max(-30, num(c.tilt_deg, 20))),
    fov_deg: Math.min(170, Math.max(5, num(c.fov_deg, 60))),
  };
}

export function createLabelStore(siteId, projection) {
  const key = `port-labels:${siteId}`;
  let items = [];
  const listeners = [];
  let seq = Date.now() % 100000;

  function normal(raw) {
    const kind = KINDS.includes(raw.kind) ? raw.kind : 'note';
    const x = +num(raw.x, 0).toFixed(2), y = +num(raw.y, 0).toFixed(2);
    const t = raw.target && raw.target.type && raw.target.id != null ? { type: String(raw.target.type), id: String(raw.target.id) } : null;
    return {
      id: raw.id ? String(raw.id) : `lbl-${(seq++).toString(36)}`,
      kind,
      target: t,
      label: String(raw.label ?? '').slice(0, 120),
      note: String(raw.note ?? '').slice(0, 2000),
      x,
      y,
      z: +num(raw.z, 0).toFixed(2),
      ...projection.toLatLon(x, y),
      camera: kind === 'camera' ? cameraOf(raw.camera || {}) : null,
    };
  }

  function save() {
    try {
      localStorage.setItem(key, JSON.stringify(items));
    } catch (e) {
      console.warn('labels not saved to browser storage', e.message);
    }
    for (const fn of listeners) fn(items);
  }

  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(raw)) items = raw.map(normal);
  } catch (e) {
    console.warn('stored labels unreadable, starting empty', e.message);
  }

  return {
    get items() {
      return items;
    },
    get: (id) => items.find((i) => i.id === id) || null,
    onChange: (fn) => listeners.push(fn),
    add(raw) {
      const item = normal(raw);
      items = [...items, item];
      save();
      return item;
    },
    update(id, patch) {
      items = items.map((i) => (i.id === id ? normal({ ...i, ...patch, camera: patch.camera ? { ...i.camera, ...patch.camera } : i.camera, id }) : i));
      save();
      return items.find((i) => i.id === id);
    },
    remove(id) {
      items = items.filter((i) => i.id !== id && !(i.target?.type === 'label' && i.target.id === id));
      save();
    },
    toJson() {
      return { site: siteId, exported_at: new Date().toISOString(), frame: FRAME, items };
    },
    fromJson(obj) {
      if (!obj || !Array.isArray(obj.items)) throw new Error('Not a labels file: it has no "items" list.');
      if (obj.site && obj.site !== siteId) throw new Error(`These labels are for site "${obj.site}", not "${siteId}".`);
      items = obj.items.filter((i) => i && Number.isFinite(+i.x) && Number.isFinite(+i.y)).map(normal);
      save();
      return items.length;
    },
  };
}
