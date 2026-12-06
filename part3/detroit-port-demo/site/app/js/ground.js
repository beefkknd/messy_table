// Ground, areas, roads and rails from site.json, merged into a handful of meshes.
import * as THREE from 'three';
import { FlatBuilder, flatMaterial } from './meshes.js';

export const GROUND = {
  land: '#d6d3c8',
  industrial: '#d0cdc4',
  parking: '#c3c2bd',
  apron: '#cbcac5',
  green: '#9fbb78',
  grass: '#ab9f8e',
  water: '#86adc4',
  road: '#868a90',
  plazaRoad: '#9a9da2',
  edge: '#f4f4f2',
  rail: '#7d766d',
  boundary: '#1e2f5e',
};

function inBox(pts, box) {
  return !box || pts.some(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
}

// The backdrop picture lies flat under the plaza and fades into the plain ground at its edges.
function backdropMesh(url, bounds) {
  const [x0, y0, x1, y1] = bounds;
  const tex = new THREE.TextureLoader().load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1, depthTest: false, depthWrite: false });
  const land = new THREE.Color(GROUND.land);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLand = { value: land };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLand;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        { vec2 e = min(vMapUv, 1.0 - vMapUv); float f = smoothstep(0.0, 0.08, min(e.x, e.y));
          vec3 c = diffuseColor.rgb; float l = dot(c, vec3(0.299, 0.587, 0.114));
          c = clamp(mix(vec3(l), c, 1.35) * 1.18 - 0.14, 0.0, 1.0);
          diffuseColor.rgb = mix(uLand, c, f); }`);
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
  mesh.renderOrder = -95;
  mesh.receiveShadow = true;
  mesh.userData.ground = true;
  return mesh;
}

function insideRing(x, y, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// A road's drawn runs: all of it, or the parts outside the traced junctions that replace it (stepped at 1 m).
function visibleRuns(road, junctions) {
  const rings = junctions.filter((j) => j.hides.includes(road.id)).map((j) => j.outline);
  if (!rings.length) return [road.points];
  const runs = [];
  let run = [];
  const add = (p) => {
    if (rings.some((r) => insideRing(p[0], p[1], r))) {
      if (run.length > 1) runs.push(run);
      run = [];
    } else run.push(p);
  };
  road.points.forEach((b, i) => {
    if (!i) return add(b);
    const a = road.points[i - 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let k = 1; k <= n; k++) add([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  });
  if (run.length > 1) runs.push(run);
  return runs;
}

export function buildGround(scene, site, dataBase) {
  const base = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ color: GROUND.land, roughness: 1 }));
  base.rotation.x = -Math.PI / 2;
  base.position.y = -0.4;
  base.renderOrder = -99;
  base.receiveShadow = true;
  base.userData.ground = true;
  scene.add(base);
  const bd = site.meta.backdrop;
  const backdrop = bd?.file && Array.isArray(bd.bounds_m) ? backdropMesh(dataBase + bd.file, bd.bounds_m) : null;
  if (backdrop) scene.add(backdrop);
  const box = site.meta.plaza_bounds_m;

  const areaB = { industrial: new FlatBuilder(), parking: new FlatBuilder(), apron: new FlatBuilder(), green: new FlatBuilder(), water: new FlatBuilder() };
  for (const a of site.areas.filter((a) => inBox(a.outline, box))) (areaB[a.kind] || areaB.industrial).polygon(a.outline, { owner: a.id });
  const order = ['industrial', 'parking', 'apron', 'green', 'water'];
  order.forEach((k, i) => {
    if (!areaB[k].idx.length) return;
    const mat = flatMaterial(GROUND[k], i, k === 'water' ? { roughness: 0.25, metalness: 0.1 } : {});
    scene.add(areaB[k].build(mat, { renderOrder: 1 + i }));
  });

  const road = new FlatBuilder(), plaza = new FlatBuilder(), edges = new FlatBuilder(), rails = new FlatBuilder();
  const sorted = site.roads.filter((r) => r.in_plaza).sort((a, b) => (a.width_m || 6) - (b.width_m || 6));
  for (const r of sorted) {
    const w = r.width_m || 6, lanes = r.lanes || 0;
    for (const pts of visibleRuns(r, site.junctions || [])) {
      (r.in_plaza && r.kind === 'service' ? plaza : road).ribbon(pts, w, { owner: r.id });
      if (w >= 6) {
        edges.ribbon(pts, 0.16, { offset: w / 2 - 0.4 });
        edges.ribbon(pts, 0.16, { offset: -w / 2 + 0.4 });
      }
      if (lanes >= 2 && r.oneway) for (let k = 1; k < lanes; k++) edges.dashes(pts, 0.14, 3, 6, { offset: -w / 2 + (k * w) / lanes });
    }
  }
  for (const r of site.rails) {
    rails.ribbon(r.points, 0.12, { offset: 0.72 });
    rails.ribbon(r.points, 0.12, { offset: -0.72 });
  }
  scene.add(road.build(flatMaterial(GROUND.road, 6, { roughness: 0.9 }), { renderOrder: 7 }));
  if (plaza.idx.length) scene.add(plaza.build(flatMaterial(GROUND.plazaRoad, 7), { renderOrder: 8 }));
  scene.add(edges.build(flatMaterial(GROUND.edge, 8), { renderOrder: 9 }));
  if (rails.idx.length) scene.add(rails.build(flatMaterial(GROUND.rail, 8), { renderOrder: 9 }));
  // the port's mapped boundary (OpenStreetMap) as a dotted line on the ground; seen from above it is the map's outline too
  const ring = site.meta.plaza_outline?.points;
  if (ring?.length > 2) {
    const fence = new FlatBuilder();
    fence.dashes([...ring, ring[0]], 2.6, 9, 7, { y: 0.05 });
    scene.add(fence.build(flatMaterial(GROUND.boundary, 9, { emissive: GROUND.boundary, emissiveIntensity: 0.25 }), { renderOrder: 10, receiveShadow: false }));
  }
  return { base, backdrop };
}
