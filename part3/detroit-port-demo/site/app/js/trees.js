// Trees scattered over the green areas near the port (two instanced meshes), so the backdrop reads as landscape.
import * as THREE from 'three';
import { pointInPolygon, rand } from './geo.js';

const SPACING = 13, MAX = 3500, REACH = 1100;

export function buildTrees(scene, site) {
  const spots = [];
  let seed = 11;
  for (const a of site.areas) {
    if (a.kind !== 'green') continue;
    const xs = a.outline.map((p) => p[0]), ys = a.outline.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (Math.hypot((x0 + x1) / 2, (y0 + y1) / 2) > REACH) continue;
    for (let x = x0; x < x1; x += SPACING) {
      for (let y = y0; y < y1; y += SPACING) {
        const px = x + (rand(seed++) - 0.5) * SPACING * 0.9, py = y + (rand(seed++) - 0.5) * SPACING * 0.9;
        if (rand(seed++) < 0.45 && pointInPolygon(px, py, a.outline)) spots.push([px, py, rand(seed++)]);
      }
    }
  }
  const list = spots.slice(0, MAX);
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.26, 3, 6).translate(0, 1.5, 0), new THREE.MeshStandardMaterial({ color: '#6d5a45', roughness: 1 }), Math.max(1, list.length));
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 1).scale(1, 1.1, 1).translate(0, 5, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true }), Math.max(1, list.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), c = new THREE.Color();
  list.forEach(([x, y, r], i) => {
    const k = 0.75 + r * 0.6;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r * 6.28);
    m.compose(new THREE.Vector3(x, 0, -y), q, s.set(k, k, k));
    trunk.setMatrixAt(i, m);
    crown.setMatrixAt(i, m);
    crown.setColorAt(i, c.setHSL(0.24 + r * 0.06, 0.38, 0.36 + r * 0.1));
  });
  trunk.count = crown.count = list.length;
  for (const t of [trunk, crown]) {
    t.castShadow = true;
    t.receiveShadow = true;
    scene.add(t);
  }
  return { count: list.length };
}
