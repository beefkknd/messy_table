// GLB assets as baked parts, drawn with one InstancedMesh per part. Lamps get per-instance colours.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const shared = new Map();
export const windowMaterials = [];

const isLamp = (name) => name.startsWith('light-') || name === 'veh-headlights' || name === 'veh-rear-lights' || name === 'veh-marker-lights';

// One material per name across all GLBs, so instanced parts of different assets batch into the same programs.
export function material(src) {
  const name = src.name || 'unnamed';
  if (shared.has(name)) return shared.get(name);
  let mat = src;
  if (isLamp(name)) {
    mat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, name });
  } else if (name === 'paint') {
    mat = new THREE.MeshPhysicalMaterial({ name, color: '#ffffff', roughness: 0.38, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.2 });
  } else if (name === 'veh-windows') {
    mat = new THREE.MeshStandardMaterial({ name, color: '#151c28', roughness: 0.04, metalness: 0.9, envMapIntensity: 1.4 });
  } else if (name === 'veh-glass') {
    mat = new THREE.MeshStandardMaterial({ name, color: '#0b1118', roughness: 0.04, metalness: 0.2, envMapIntensity: 1.6, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
  } else if (name === 'veh-lens') {
    mat = new THREE.MeshStandardMaterial({ name, color: '#0d0f12', roughness: 0.03, metalness: 0, envMapIntensity: 2, transparent: true, opacity: 0.15, depthWrite: false }); // dark, so the lamp behind keeps its colour
  } else if (name === 'veh-chrome') {
    mat = new THREE.MeshStandardMaterial({ name, color: '#e8ebee', roughness: 0.12, metalness: 1, envMapIntensity: 1.5 });
  } else if (name === 'window-glass') {
    mat = src.clone();
    mat.emissive = new THREE.Color('#ffd9a0');
    mat.emissiveIntensity = 0;
    windowMaterials.push(mat);
  }
  shared.set(name, mat);
  return mat;
}

export async function loadAsset(url, entry = {}) {
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const owners = new Set([...(entry.movable || []), ...(entry.optional || [])]);
  const lampObjects = new Set((entry.lights || []).map((l) => l.object));
  const parts = [];
  const pivots = new Map();
  const bounds = new THREE.Box3();
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    let owner = 'base', lampKey = null;
    for (let a = obj; a && a !== root; a = a.parent) {
      if (!lampKey && lampObjects.has(a.name)) lampKey = a.name;
      if (owners.has(a.name)) {
        owner = a.name;
        if (!pivots.has(owner)) pivots.set(owner, a.matrixWorld.clone());
        break;
      }
    }
    const matName = obj.material.name || 'unnamed';
    if (isLamp(matName)) lampKey = lampKey || matName;
    else lampKey = null;
    const g = obj.geometry.clone();
    const local = owner === 'base' ? obj.matrixWorld : pivots.get(owner).clone().invert().multiply(obj.matrixWorld);
    g.applyMatrix4(local);
    g.computeBoundingBox();
    if (owner === 'base') bounds.union(g.boundingBox);
    parts.push({ geometry: g, material: material(obj.material), matName, owner, lampKey });
  });
  return { name: entry.name || url, entry, parts, pivots, bounds };
}

export async function loadKit(base, manifest, names) {
  const list = manifest?.assets || [];
  const wanted = list.filter((a) => names.includes(a.name));
  const loaded = await Promise.all(wanted.map((a) => loadAsset(base + a.file, a).catch((e) => console.warn(`kit ${a.file}: ${e.message}`))));
  return new Map(loaded.filter(Boolean).map((a) => [a.entry.name, a]));
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const tmp = new THREE.Matrix4(), rot = new THREE.Matrix4();

export class KitInstances {
  constructor(asset, count, { scene, castShadow = true, receiveShadow = true, pick = null, own = false } = {}) {
    this.asset = asset;
    this.count = count;
    this.base = Array.from({ length: count }, () => new THREE.Matrix4());
    this.angles = new Map();
    this.hidden = new Set();
    this.meshes = asset.parts.map((p) => {
      const m = new THREE.InstancedMesh(p.geometry, own ? p.material.clone() : p.material, count);
      m.castShadow = castShadow && !p.lampKey;
      m.receiveShadow = receiveShadow && !p.lampKey;
      m.userData.part = p;
      if (pick) m.userData.pick = pick;
      if (p.lampKey || p.matName === 'paint') {
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(p.lampKey ? 0.05 : 1), 3);
      }
      m.frustumCulled = false;
      scene.add(m);
      return m;
    });
  }

  setBase(i, matrix) {
    this.base[i].copy(matrix);
  }

  setAngle(i, owner, angle) {
    this.angles.set(`${i}|${owner}`, angle);
  }

  hideOwner(i, owner, hidden = true) {
    const key = `${i}|${owner}`;
    if (hidden) this.hidden.add(key);
    else this.hidden.delete(key);
  }

  setLamp(i, key, color) {
    for (const m of this.meshes) {
      const p = m.userData.part;
      if (p.lampKey === key || p.matName === key) m.setColorAt(i, color);
    }
  }

  setLampAll(key, color) {
    for (let i = 0; i < this.count; i++) this.setLamp(i, key, color);
  }

  setPaint(i, color) {
    for (const m of this.meshes) if (m.userData.part.matName === 'paint') m.setColorAt(i, color);
  }

  commit(colours = true) {
    for (const m of this.meshes) {
      const p = m.userData.part;
      const pivot = p.owner === 'base' ? null : this.asset.pivots.get(p.owner);
      for (let i = 0; i < this.count; i++) {
        if (!pivot && !this.hidden.size) {
          m.setMatrixAt(i, this.base[i]);
          continue;
        }
        const key = `${i}|${p.owner}`;
        if (this.hidden.has(key)) {
          m.setMatrixAt(i, ZERO);
          continue;
        }
        if (!pivot) {
          m.setMatrixAt(i, this.base[i]);
          continue;
        }
        tmp.multiplyMatrices(this.base[i], pivot);
        const a = this.angles.get(key) || 0;
        if (a) tmp.multiply(rot.makeRotationX(a));
        m.setMatrixAt(i, tmp);
      }
      m.instanceMatrix.needsUpdate = true;
      if (colours && m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    }
  }

  // Fade the whole asset (needs `own` materials so other assets sharing a material are not touched).
  setOpacity(a) {
    for (const m of this.meshes) {
      m.material.transparent = a < 0.999;
      m.material.opacity = a;
      m.material.depthWrite = a > 0.5;
      m.visible = a > 0.01;
    }
  }

  commitColours() {
    for (const m of this.meshes) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
}

// World matrix for a kit object standing at site (x, y) turned to `deg` (Blender Z rotation = three Y rotation).
const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
export function placeMatrix(x, y, deg, out = new THREE.Matrix4(), z = 0, scale = null) {
  q.setFromAxisAngle(up, (deg * Math.PI) / 180);
  return out.compose(new THREE.Vector3(x, z, -y), q, scale || new THREE.Vector3(1, 1, 1));
}

// Crisp outline of every instance of an asset, as one LineSegments (for canopies and booths read at a glance).
export function instanceEdges(inst, { threshold = 35, colour = '#26324d', opacity = 0.75 } = {}) {
  const parts = inst.asset.parts.filter((p) => p.owner === 'base' && !p.lampKey);
  const edges = parts.map((p) => new THREE.EdgesGeometry(p.geometry, threshold).getAttribute('position').array);
  const total = edges.reduce((s, a) => s + a.length, 0) * inst.count;
  const out = new Float32Array(total);
  const v = new THREE.Vector3();
  let k = 0;
  for (let i = 0; i < inst.count; i++) {
    for (const a of edges) {
      for (let j = 0; j < a.length; j += 3) {
        v.set(a[j], a[j + 1], a[j + 2]).applyMatrix4(inst.base[i]);
        out[k++] = v.x;
        out[k++] = v.y;
        out[k++] = v.z;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity }));
}
