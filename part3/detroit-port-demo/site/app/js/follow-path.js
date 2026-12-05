// The followed vehicle's remaining route, drawn as an amber ribbon that shortens as the vehicle drives.
import * as THREE from 'three';
import { FlatBuilder } from './meshes.js';

const STEP = 2;

export function createFollowPath(scene) {
  let mesh = null, route = null;
  const mat = new THREE.MeshBasicMaterial({ color: '#e3a72b', transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false });
  return {
    set(vehicle) {
      if (mesh) {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh = null;
      }
      route = vehicle?.route || null;
      if (!route) return;
      const { xs, ys, n, step } = route.path;
      const pts = [];
      for (let k = 0; k < n; k += Math.round(STEP / step)) pts.push([xs[k], ys[k]]);
      const b = new FlatBuilder();
      b.ribbon(pts, 0.9, { y: 0.12 });
      mesh = b.build(mat, { renderOrder: 30, receiveShadow: false });
      scene.add(mesh);
    },
    update(vehicle) {
      if (!mesh || !vehicle) return;
      const k = Math.max(0, Math.floor((vehicle.s + vehicle.front) / STEP));
      mesh.geometry.setDrawRange(k * 6, Infinity);
    },
  };
}
