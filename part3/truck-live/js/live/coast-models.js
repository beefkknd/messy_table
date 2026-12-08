// The roadside models made in Blender (truck-lab/model/coast_props.py): cypress, pine, scrub, rocks, sea stacks and an
// islet, each in levels of detail, as one GLB. Returns plain geometries by model and level, the foliage atlas, and where
// a tree could stand on each island (page coordinates, the model's own units).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const URL_ = new URL('./glb/coast-props.glb', import.meta.url).href;

export async function loadCoastModels() {
  const gltf = await new GLTFLoader().loadAsync(URL_);
  const models = {}, anchors = {};
  let atlas = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const a = /^(.+)_anchors$/.exec(o.name);
    if (a && o.userData.anchors) anchors[a[1]] = JSON.parse(o.userData.anchors);
    if (!o.isMesh) return;
    const m = /^(.+)_lod(\d)_(solid|leaf)$/.exec(o.name);
    if (!m) return;
    const [, name, lod, part] = m;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    g.userData.glb = o.name; // checks: every tree and rock drawn comes from the file
    if (part === 'leaf') atlas ??= o.material.map;
    ((models[name] ??= [])[+lod] ??= {})[part] = g;
  });
  if (atlas) {
    atlas.anisotropy = 8;
    atlas.colorSpace = THREE.SRGBColorSpace;
  }
  return { models, anchors, atlas };
}
