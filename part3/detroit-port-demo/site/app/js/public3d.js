// Public-service places from public.json (fire, police, schools, libraries...): small standing pins of the same board
// family as the other signs (boards.js), always shown, flat on the 2D map, the name on hover. Fire and police are larger
// and stronger.
import * as THREE from 'three';
import { boardFrame, placeLabel } from './boards.js';

const KIND = {
  fire: { code: 'FS', label: 'Fire station', strong: true },
  police: { code: 'PD', label: 'Police', strong: true },
  hospital: { code: 'H', label: 'Hospital', strong: true },
  school: { code: 'SC', label: 'School' },
  library: { code: 'LB', label: 'Library' },
  community: { code: 'CC', label: 'Community centre' },
  government: { code: 'GV', label: 'Government office' },
  post: { code: 'PO', label: 'Post office' },
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function loadPublic(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return [];
    const list = await r.json();
    return Array.isArray(list) ? list.filter((p) => p && p.name && KIND[p.kind] && Number.isFinite(p.x) && Number.isFinite(p.y)) : [];
  } catch {
    return [];
  }
}

export function createPublicMarks({ layer, stage, mapView, list }) {
  layer.innerHTML = list.map((p, k) => {
    const K = KIND[p.kind];
    return `<button class="pub-mk k-${p.kind}${K.strong ? ' strong' : ''}" type="button" data-k="${k}" aria-label="${esc(K.label)}: ${esc(p.name)}"><b>${K.code}</b><span class="pub-tip">${esc(p.name)}<small>${esc(K.label)} · OpenStreetMap</small></span></button>`;
  }).join('');
  const marks = [...layer.children];
  const v = new THREE.Vector3(), p3 = new THREE.Vector3();
  return {
    update() {
      layer.hidden = !list.length;
      if (!list.length) return;
      const cam = stage.camera, w = stage.canvas.clientWidth, h = stage.canvas.clientHeight;
      const frame = boardFrame(cam, 28 * (1 - mapView.t)), ref = cam.position.distanceTo(stage.controls.target);
      list.forEach((p, k) => {
        p3.set(p.x, 0, -p.y);
        v.copy(p3).project(cam);
        const off = v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05;
        const strong = KIND[p.kind].strong;
        const ok = !off && placeLabel(marks[k], p3, frame, cam, w, h, { ref, min: strong ? 0.8 : 0.6, max: strong ? 1.3 : 1 });
        marks[k].style.visibility = ok ? '' : 'hidden';
      });
    },
  };
}
