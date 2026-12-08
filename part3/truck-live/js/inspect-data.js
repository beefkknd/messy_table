// The inspection truck from vehicles/glb/truck-inspection-2.{glb,json}: its named nodes, the unpack sequence
// (hinges and slides per step), and the pose of every node at any time T of the sequence, computed from the step
// data alone so that scrubbing to T always gives the same picture.
// Manifest axes (front +x, left +y, up +z) map to three.js as (x, z, -y), a proper rotation, so angles keep their sign.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const BASE = 'vehicles/glb/';
export const MODEL = 'truck-inspection-3'; // the only model shipped with this page
export const POLISHED = MODEL === 'truck-inspection-3';
export const OBJECTS = 'xray-objects-2';
export const b2t = ([x, y, z]) => new THREE.Vector3(x, z, -y);
export const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

const json = (url) => fetch(url).then((r) => {
  if (!r.ok) throw new Error(`${url.split('/').pop()}: HTTP ${r.status}`);
  return r.json();
});

// A slide path as cumulative lengths, so a fraction of the step maps to a point at constant speed.
function pathOf(points) {
  const pts = points.map(b2t), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return { pts, cum, length: cum.at(-1) };
}

function pointOnPath(path, u, out) {
  if (!path.length) return out.copy(path.pts[0]);
  const s = u * path.length;
  let i = 1;
  while (i < path.pts.length - 1 && path.cum[i] < s) i++;
  const span = path.cum[i] - path.cum[i - 1] || 1;
  return out.copy(path.pts[i - 1]).lerp(path.pts[i], (s - path.cum[i - 1]) / span);
}

export async function loadTruck() {
  const [gltf, info] = await Promise.all([new GLTFLoader().loadAsync(BASE + MODEL + '.glb'), json(BASE + MODEL + '.json')]);
  const root = gltf.scene;
  const nodes = new Map();
  for (const n of info.nodes) {
    const node = root.getObjectByName(n.name);
    if (!node) throw new Error(`node ${n.name} missing from ${MODEL}.glb`);
    nodes.set(n.name, { ...n, node, restPos: node.position.clone(), restQuat: node.quaternion.clone(), lift: n.lift_m ? b2t(n.lift_m) : null, meshes: [] });
  }
  for (const n of nodes.values()) n.node.traverse((o) => o.isMesh && n.meshes.push(o));
  let start = 0;
  const steps = info.sequence.steps.map((s) => {
    const step = {
      ...s, start, end: start + s.duration_s, short: s.label.split(':')[0],
      moves: s.moves.map((m) => (m.type === 'hinge'
        ? { ...m, pivot: b2t(m.pivot_m), axis: b2t(m.axis).normalize(), angle: THREE.MathUtils.degToRad(m.angle_deg) }
        : { ...m, path: pathOf(m.path_m) })),
    };
    start = step.end;
    return step;
  });
  return { root, info, nodes, steps, total: start };
}

const q = new THREE.Quaternion(), v = new THREE.Vector3(), p = new THREE.Vector3();

// Every node at sequence time T (seconds) and shell opening k (0 closed, 1 lifted off by lift_m).
export function poseAt(truck, T, open = 0) {
  for (const n of truck.nodes.values()) {
    n.node.position.copy(n.restPos);
    n.node.quaternion.copy(n.restQuat);
    if (n.lift && open) n.node.position.addScaledVector(n.lift, ease(open));
  }
  for (const s of truck.steps) {
    if (T <= s.start) break;
    const u = ease((T - s.start) / s.duration_s);
    for (const m of s.moves) {
      const o = truck.nodes.get(m.node)?.node;
      if (!o) continue;
      if (m.type === 'hinge') {
        q.setFromAxisAngle(m.axis, m.angle * u);
        v.copy(o.position).sub(m.pivot).applyQuaternion(q);
        o.position.copy(m.pivot).add(v);
        o.quaternion.premultiply(q);
      } else {
        o.position.add(pointOnPath(m.path, u, p));
      }
    }
  }
  truck.root.updateMatrixWorld(true);
}

// The step running at T (1-based number, or 0 before the first starts).
export function stepAt(truck, T) {
  let k = 0;
  for (const s of truck.steps) if (T > s.start + 1e-6) k = s.id;
  return k;
}
