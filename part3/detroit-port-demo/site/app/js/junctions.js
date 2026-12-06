// Junctions traced from the aerial photos (site.json junctions): pavement where the map has only centrelines, in the lane
// fans' own asphalt so the throat runs into the fans without a seam, with islands, grass, kerbs and barriers on top.
// ground.js leaves the hidden roads out inside each junction's outline.
import * as THREE from 'three';
import { FlatBuilder, flatMaterial } from './meshes.js';
import { grainTexture } from './textures.js';
import { GROUND } from './ground.js';
import { ASPHALT, kerbGeometry } from './surfaces.js';

const ISLAND = '#cfcdc6';
const KERB = '#d9d7d0';
const BARRIER = '#bdbbb4';

// Below the lane fans (10), above the road ribbons and their paint (7 to 9) the junction replaces.
const LAYERS = {
  road: { order: 9.3, mat: () => flatMaterial(GROUND.plazaRoad, 7) },
  passenger: { order: 9.4, uv: 5, mat: () => flatMaterial(ASPHALT.passenger, 9, { map: grainTexture({ seed: 3, amount: 0.09 }) }) },
  commercial: { order: 9.45, uv: 5, mat: () => flatMaterial(ASPHALT.commercial, 9, { map: grainTexture({ seed: 3, amount: 0.09 }) }) },
  grass: { order: 9.6, uv: 9, mat: () => flatMaterial(GROUND.grass, 4, { map: grainTexture({ seed: 21, amount: 0.16 }) }) },
  island: { order: 9.7, mat: () => flatMaterial(ISLAND, 9) },
};

export function buildJunctions(scene, site) {
  const list = site.junctions || [];
  const flat = Object.fromEntries(Object.keys(LAYERS).map((k) => [k, new FlatBuilder()]));
  const kerbs = [], barriers = [];
  for (const j of list) {
    for (const s of j.surfaces) flat[s.kind]?.polygon(s.outline, { owner: j.id });
    for (const k of j.kerbs) (k.height_m >= 0.5 ? barriers : kerbs).push(k);
  }
  for (const [kind, b] of Object.entries(flat)) {
    if (!b.idx.length) continue;
    const { order, uv, mat } = LAYERS[kind];
    scene.add(b.build(mat(), { renderOrder: order, uvScale: uv }));
  }
  const raised = (items, width, color) => {
    if (!items.length) return;
    const groups = new Map();
    for (const k of items) groups.set(k.height_m, [...(groups.get(k.height_m) || []), k.points]);
    for (const [h, lines] of groups) {
      const mesh = new THREE.Mesh(kerbGeometry(lines, width, h), new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
  };
  raised(kerbs, 0.3, KERB);
  raised(barriers, 0.5, BARRIER);
  return { counts: { junctions: list.length, kerbs: kerbs.length, barriers: barriers.length } };
}
