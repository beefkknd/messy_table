// Labels drawn in 3D: pins, user-placed light masts, and camera view cones.
import * as THREE from 'three';
import { DEG } from './geo.js';
import { KitInstances, placeMatrix } from './kit.js';

export const KIND_COLOUR = {
  camera: '#2ab4e2', 'light-pole': '#8fd9f6', lane: '#137fb0', booth: '#4f8fc7', building: '#9aa8bf', sign: '#b8c6db', place: '#2ab4e2', note: '#c9d3e1',
};
const SELECTED = '#e3a72b';

export function cameraFrustum(cam, length) {
  const h = Math.tan((cam.fov_deg * DEG) / 2) * length;
  const v = h * (9 / 16);
  const g = new THREE.BufferGeometry();
  const p = [0, 0, 0, length, v, h, length, v, -h, length, -v, -h, length, -v, h];
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
  g.computeVertexNormals();
  return g;
}

export function cameraReach(cam) {
  const t = cam.tilt_deg * DEG;
  return t > 0.05 ? Math.min(70, (cam.height_m / Math.sin(t)) * 1.15) : 45;
}

export function createLabel3D(scene, kit) {
  const group = new THREE.Group();
  scene.add(group);
  let masts = null, mastIds = [], level = 0;
  const stemGeo = new THREE.CylinderGeometry(0.12, 0.12, 1, 6).translate(0, 0.5, 0);
  const headGeo = new THREE.SphereGeometry(0.9, 16, 10);
  const bodyGeo = new THREE.BoxGeometry(0.7, 0.4, 0.4);

  function clear() {
    for (const c of [...group.children]) {
      group.remove(c);
      if (c.geometry && ![stemGeo, headGeo, bodyGeo].includes(c.geometry)) c.geometry.dispose();
    }
    if (masts) for (const m of masts.meshes) scene.remove(m);
    masts = null;
  }

  function rebuild(items, selectedId) {
    clear();
    const userMasts = items.filter((i) => i.kind === 'light-pole' && !i.target);
    mastIds = userMasts.map((i) => i.id);
    if (userMasts.length && kit.get('light-mast')) {
      masts = new KitInstances(kit.get('light-mast'), userMasts.length, { scene, pick: { kind: 'label', ids: mastIds } });
      const m = new THREE.Matrix4();
      userMasts.forEach((it, i) => masts.setBase(i, placeMatrix(it.x, it.y, 0, m, 0, new THREE.Vector3(1, Math.max(4, it.z || 12) / 12.07, 1))));
      masts.commit();
      setLevel(level);
    }
    for (const it of items) {
      const colour = it.id === selectedId ? SELECTED : KIND_COLOUR[it.kind] || '#ffffff';
      if (it.kind === 'camera' && it.camera) {
        const c = it.camera;
        const rig = new THREE.Group();
        rig.position.set(it.x, c.height_m, -it.y);
        rig.rotation.set(0, c.heading_deg * DEG, -c.tilt_deg * DEG, 'YZX');
        const fill = new THREE.Mesh(cameraFrustum(c, cameraReach(c)), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(fill.geometry), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.9 }));
        const body = new THREE.Mesh(bodyGeo, new THREE.MeshStandardMaterial({ color: '#f4f4f2', roughness: 0.4 }));
        body.castShadow = true;
        for (const o of [fill, edges, body]) o.userData.labelId = it.id;
        rig.add(fill, edges, body);
        group.add(rig);
        continue;
      }
      if (it.kind === 'light-pole' && !it.target) continue;
      const top = Math.max(6, (it.z || 0) + 5);
      const stem = new THREE.Mesh(stemGeo, new THREE.MeshBasicMaterial({ color: colour }));
      stem.scale.set(1, top, 1);
      stem.position.set(it.x, 0, -it.y);
      const head = new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial({ color: colour }));
      head.position.set(it.x, top + 0.6, -it.y);
      stem.userData.labelId = head.userData.labelId = it.id;
      group.add(stem, head);
    }
  }

  function setLevel(l) {
    level = l;
    if (!masts) return;
    const c = new THREE.Color(1, 1, 1).multiplyScalar(0.25 + 3.2 * l);
    masts.setLampAll('mast_head_a', c);
    masts.setLampAll('mast_head_b', c);
    masts.commitColours();
  }

  return {
    rebuild,
    setLevel,
    pickMeshes: () => [...group.children.flatMap((c) => (c.isGroup ? c.children : [c])), ...(masts?.meshes || [])],
  };
}
