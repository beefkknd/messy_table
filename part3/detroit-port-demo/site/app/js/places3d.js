// Everyday places in 3D: a tall pin per place with its name tag as a small standing board (boards.js). Labels share the tag layer.
import * as THREE from 'three';
import { PLACE_COLOUR, GROUP_CODE } from './mapdraw.js';
import { fmtDistance } from './geo.js';
import { FlatBuilder } from './meshes.js';
import { boardFrame, placeLabel } from './boards.js';

export function createPlaces3D(scene, layer, places, stage, onPick) {
  const pins = [];
  const stemGeo = new THREE.CylinderGeometry(0.22, 0.22, 1, 6).translate(0, 0.5, 0);
  const headGeo = new THREE.SphereGeometry(1, 20, 12);
  const tags = new Map();
  for (const p of places) {
    const colour = PLACE_COLOUR;
    const stem = new THREE.Mesh(stemGeo, new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.4 }));
    stem.position.set(p.x, 0, -p.y);
    const head = new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial({ color: colour, toneMapped: false }));
    stem.userData.place = head.userData.place = p;
    scene.add(stem, head);
    pins.push({ p, stem, head });
    const el = document.createElement('button');
    el.className = 'tag place-tag';
    el.innerHTML = `<i class="pdot">${GROUP_CODE[p.group] || 'PL'}</i><b></b><small></small>`;
    el.querySelector('b').textContent = p.name;
    el.querySelector('small').textContent = fmtDistance(p.distance_m);
    el.addEventListener('click', () => onPick(p));
    layer.appendChild(el);
    tags.set(p.id, el);
  }
  const v = new THREE.Vector3();
  const linkMat = new THREE.MeshBasicMaterial({ color: '#e3a72b', transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
  let linkMesh = null;
  return {
    // A dashed ground line from the port to the chosen place.
    link(p) {
      if (linkMesh) {
        scene.remove(linkMesh);
        linkMesh.geometry.dispose();
      }
      const b = new FlatBuilder();
      const d = Math.hypot(p.x, p.y);
      b.dashes([[0, 0], [p.x, p.y]], Math.max(2, d / 260), Math.max(8, d / 60), Math.max(6, d / 90), { y: 0.3 });
      linkMesh = b.build(linkMat, { renderOrder: 31, receiveShadow: false });
      scene.add(linkMesh);
    },
    pickMeshes: () => pins.flatMap((x) => [x.stem, x.head]),
    update(selectedId, visible) {
      const { camera, canvas } = stage;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const frame = boardFrame(camera), ref = camera.position.distanceTo(stage.controls.target);
      for (const { p, stem, head } of pins) {
        const d = camera.position.distanceTo(head.position.set(p.x, 0, -p.y));
        const k = Math.max(0.5, d / 260);
        const top = 10 + 22 * k;
        stem.scale.set(k, top, k);
        head.position.set(p.x, top + 1.2 * k, -p.y);
        head.scale.setScalar(1.3 * k * (p.id === selectedId ? 1.6 : 1));
        stem.visible = head.visible = visible;
        const el = tags.get(p.id);
        v.copy(head.position).project(camera);
        const on = visible && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
        el.style.display = on ? '' : 'none';
        if (on && !placeLabel(el, head.position, frame, camera, w, h, { ref, ax: 0, ay: 0, dx: 12, dy: -12 })) el.style.display = 'none';
        el.classList.toggle('sel', p.id === selectedId);
      }
    },
  };
}

// Name tags for fixed points (port buildings, road names) as small standing boards over their point.
export function createWorldTags(layer, items, stage, cls = '', maxDist = 1400) {
  const v = new THREE.Vector3();
  const els = items.map((it) => {
    const el = document.createElement('div');
    el.className = `tag ${cls}`;
    el.textContent = it.name;
    layer.appendChild(el);
    return el;
  });
  return {
    update() {
      const { camera, canvas } = stage;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const frame = boardFrame(camera), ref = camera.position.distanceTo(stage.controls.target);
      items.forEach((it, i) => {
        const p = new THREE.Vector3(it.x, it.z, -it.y);
        const d = p.distanceTo(camera.position);
        v.copy(p).project(camera);
        const on = v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && d < maxDist;
        els[i].style.display = on ? '' : 'none';
        if (on && !placeLabel(els[i], p, frame, camera, w, h, { ref })) els[i].style.display = 'none';
      });
    },
  };
}
