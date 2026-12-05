// The Labels tab: tools to place cameras, masts and points; attach labels to picked objects; edit, delete,
// view through a camera; Import and Export of labels.json.
import { KINDS } from './labels.js';
import { KIND_COLOUR } from './label3d.js';

const HINTS = {
  select: 'Click a light pole, lane, booth or building to label it.',
  camera: 'Click where the camera stands. Tip: select a light pole first to mount one on it.',
  mast: 'Click on the ground to place a light mast.',
  note: 'Click anywhere to drop a labelled point.',
};
const NAMES = { booth: 'Booth', pole: 'Light pole', lane: 'Lane', building: 'Building', place: 'Place', label: 'Label' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createLabelPanel(root, app) {
  const store = app.labels;
  const tools = root.querySelector('#tools'), hint = root.querySelector('#tool-hint');
  const picked = root.querySelector('#picked'), editor = root.querySelector('#editor'), list = root.querySelector('#label-list');
  let tool = 'select', pick = null, quiet = false;

  function setTool(t) {
    tool = t;
    for (const b of tools.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tool === t);
    hint.textContent = HINTS[t];
    app.canvasCursor(t === 'select' ? '' : 'crosshair');
  }
  tools.addEventListener('click', (e) => e.target.dataset.tool && setTool(e.target.dataset.tool));

  function towardPlaza(x, y) {
    const row = app.plaza.rows.reduce((best, r) => (!best || Math.hypot(r.centre[0] - x, r.centre[1] - y) < Math.hypot(best.centre[0] - x, best.centre[1] - y) ? r : best), null);
    return row ? (Math.atan2(row.centre[1] - y, row.centre[0] - x) * 180) / Math.PI : 0;
  }

  function cameraOnPole(p) {
    const item = store.add({
      kind: 'camera', target: { type: p.labelId ? 'label' : 'pole', id: p.labelId || p.id }, label: `Camera on ${p.name || p.id}`,
      note: p.source === 'estimate' ? 'Mounted on an estimated mast position.' : '', x: p.x, y: p.y, z: Math.max(3, p.height - 1.5),
      camera: { height_m: Math.max(3, p.height - 1.5), heading_deg: towardPlaza(p.x, p.y), tilt_deg: 22, fov_deg: 62 },
    });
    select(item.id);
  }

  function showPick(p) {
    pick = p;
    if (!p) {
      picked.hidden = true;
      return;
    }
    const pole = p.type === 'pole' ? p.item : null;
    const title = p.type === 'place' ? p.item.name : p.item.name || p.item.id;
    picked.hidden = false;
    picked.innerHTML = `<h6>${esc(NAMES[p.type] || p.type)}</h6><b>${esc(title)}</b>
      ${pole?.source === 'estimate' ? '<p class="muted">Estimated mast position (none mapped). Move or replace as needed.</p>' : ''}
      <div class="row">${pole ? '<button data-act="cam" class="primary">Add camera on this pole</button>' : ''}<button data-act="label">Add label</button></div>`;
    picked.querySelector('[data-act="label"]').onclick = () => {
      const kind = { pole: 'light-pole', booth: 'booth', lane: 'lane', building: 'building', place: 'place' }[p.type] || 'note';
      const item = store.add({ kind, target: { type: p.type, id: p.item.id }, label: title, x: p.x, y: p.y, z: p.z || 0 });
      select(item.id);
    };
    if (pole) picked.querySelector('[data-act="cam"]').onclick = () => cameraOnPole({ ...pole, height: pole.height_m || 12 });
  }

  function select(id) {
    if (id) showPick(null);
    app.select(id);
  }

  function renderEditor() {
    const it = store.get(app.selected());
    if (!it) {
      editor.hidden = true;
      return;
    }
    editor.hidden = false;
    const c = it.camera;
    const num = (name, label, v, min, max, step, unit) =>
      `<label class="num"><span>${label}</span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${v}"><input type="number" name="${name}" min="${min}" max="${max}" step="${step}" value="${v}"><em>${unit}</em></label>`;
    editor.innerHTML = `<h6>Label <span class="muted">${esc(it.id)}</span></h6>
      <label><span>Kind</span><select name="kind">${KINDS.map((k) => `<option ${k === it.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label><span>Label</span><input name="label" value="${esc(it.label)}" placeholder="Short name"></label>
      <label><span>Note</span><textarea name="note" rows="2" placeholder="Anything worth knowing">${esc(it.note)}</textarea></label>
      ${it.kind === 'light-pole' && !it.target ? num('z', 'Height', it.z || 12, 4, 30, 0.5, 'm') : ''}
      ${c ? num('height_m', 'Height', c.height_m, 1, 40, 0.5, 'm') + num('heading_deg', 'Heading', Math.round(c.heading_deg), 0, 359, 1, '°') + num('tilt_deg', 'Tilt down', c.tilt_deg, -10, 89, 1, '°') + num('fov_deg', 'Field of view', c.fov_deg, 10, 120, 1, '°') : ''}
      <p class="coords">x ${it.x.toFixed(1)} m · y ${it.y.toFixed(1)} m · ${it.lat.toFixed(6)}, ${it.lon.toFixed(6)}${it.target ? ` · on ${esc(it.target.type)} ${esc(it.target.id)}` : ''}</p>
      <div class="row">${c ? '<button type="button" data-act="look" class="primary">View through camera</button>' : ''}
        ${it.kind === 'light-pole' ? '<button type="button" data-act="cam">Add camera here</button>' : ''}
        <button type="button" data-act="del" class="danger">Delete</button></div>`;
    editor.oninput = (e) => {
      const f = e.target;
      if (!f.name) return;
      for (const twin of editor.querySelectorAll(`[name="${f.name}"]`)) if (twin !== f) twin.value = f.value;
      const v = f.value;
      quiet = true;
      if (['height_m', 'heading_deg', 'tilt_deg', 'fov_deg'].includes(f.name)) {
        store.update(it.id, { camera: { [f.name]: +v }, ...(f.name === 'height_m' ? { z: +v } : {}) });
      } else if (f.name === 'z') store.update(it.id, { z: +v });
      else if (f.name === 'label' || f.name === 'note') store.update(it.id, { [f.name]: v });
      quiet = false;
    };
    editor.onchange = (e) => {
      if (e.target.name === 'kind') {
        const kind = e.target.value;
        store.update(it.id, { kind, camera: kind === 'camera' ? { height_m: it.z || 8 } : null });
        if (kind !== 'camera') store.update(it.id, { camera: null });
        renderEditor();
      }
    };
    editor.querySelector('[data-act="del"]').onclick = () => {
      store.remove(it.id);
      app.select(null);
    };
    const look = editor.querySelector('[data-act="look"]');
    if (look) look.onclick = () => app.lookThrough(store.get(it.id));
    const cam = editor.querySelector('[data-act="cam"]');
    if (cam) cam.onclick = () => cameraOnPole({ id: it.target?.id || it.id, labelId: it.target ? null : it.id, name: it.label, x: it.x, y: it.y, height: it.z || 12, source: 'user' });
  }

  function renderList() {
    const items = store.items;
    list.innerHTML = items.length
      ? items.map((i) => `<li data-id="${esc(i.id)}" class="${i.id === app.selected() ? 'sel' : ''}"><i style="background:${KIND_COLOUR[i.kind]}"></i><b>${esc(i.label || '(no label)')}</b><small>${esc(i.kind)}</small></li>`).join('')
      : '<li class="empty">No labels yet.</li>';
  }
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    const it = store.get(li.dataset.id);
    select(it.id);
    app.flyTo(it.x, it.y, 70);
  });

  root.querySelector('#export-btn').onclick = () => {
    const blob = new Blob([JSON.stringify(store.toJson(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'labels.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    app.toast(`Exported ${store.items.length} labels to labels.json`);
  };
  const file = root.querySelector('#import-file');
  root.querySelector('#import-btn').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    try {
      const n = store.fromJson(JSON.parse(await f.text()));
      app.select(null);
      app.toast(`Imported ${n} labels from ${f.name}`);
    } catch (e) {
      app.toast(`Import failed: ${e.message}`, true);
    }
  };

  store.onChange(() => {
    renderList();
    if (!quiet) renderEditor();
  });
  renderList();

  return {
    get tool() {
      return tool;
    },
    setTool,
    refresh() {
      renderList();
      renderEditor();
    },
    // A click in either view while the Labels tab is open.
    click(hit) {
      if (tool === 'camera') {
        if (hit.type === 'pole') return cameraOnPole({ ...hit.item, height: hit.item.height_m || 12 });
        if (hit.type === 'label' && hit.item?.kind === 'light-pole' && !hit.item.target) {
          return cameraOnPole({ id: hit.item.id, labelId: hit.item.id, name: hit.item.label, x: hit.item.x, y: hit.item.y, height: hit.item.z || 12, source: 'user' });
        }
        const item = store.add({ kind: 'camera', label: 'Camera', x: hit.x, y: hit.y, z: 6, camera: { height_m: 6, heading_deg: towardPlaza(hit.x, hit.y), tilt_deg: 20, fov_deg: 60 } });
        setTool('select');
        return select(item.id);
      }
      if (tool === 'mast') {
        const item = store.add({ kind: 'light-pole', label: 'Light mast', note: 'Placed by user', x: hit.x, y: hit.y, z: 12 });
        setTool('select');
        return select(item.id);
      }
      if (tool === 'note') {
        const item = store.add({ kind: 'note', label: 'Point', x: hit.x, y: hit.y, z: 0 });
        setTool('select');
        return select(item.id);
      }
      if (hit.type === 'label') return select(hit.item.id);
      select(null);
      showPick(['pole', 'booth', 'lane', 'building', 'place'].includes(hit.type) ? hit : null);
    },
    clearPick: () => showPick(null),
  };
}
