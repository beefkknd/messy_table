// Plaza buildings extruded from their outlines in the kit's white/navy/gold look; windows are drawn in the
// shader and glow at dusk. The surroundings are the flat backdrop picture, not modelled.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { polygonArea, centroid } from './geo.js';
import { driveThrough, boothCanopies, canopyBase, columnSpots } from './canopies.js';

const FLOOR = 3.8;

// Walls from the ground (or, for a canopy, a fascia from its underside) to the roof; a canopy also gets its soffit.
function extrude(list, canopies) {
  const pos = [], nor = [], wall = [], idx = [], tri = [];
  list.forEach((b, bi) => {
    let pts = b.outline;
    if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
    if (polygonArea(pts) < 0) pts = [...pts].reverse();
    const h = Math.max(3, b.height_m || 8);
    const base = canopies.has(b.id) ? canopyBase(b) : 0;
    const seed = (bi * 7.31) % 97;
    let u = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.01) continue;
      const nx = (y1 - y0) / len, nz = (x1 - x0) / len;
      const k = pos.length / 3;
      pos.push(x0, base, -y0, x1, base, -y1, x1, h, -y1, x0, h, -y0);
      for (let j = 0; j < 4; j++) nor.push(nx, 0, nz);
      wall.push(u, base, h, seed, u + len, base, h, seed, u + len, h, h, seed, u, h, h, seed);
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
      tri.push(b.id, b.id);
      u += len;
    }
    const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const k = pos.length / 3;
    for (const p of contour) {
      pos.push(p.x, h, -p.y);
      nor.push(0, 1, 0);
      wall.push(0, -1, h, seed);
    }
    for (const f of faces) {
      idx.push(k + f[0], k + f[1], k + f[2]);
      tri.push(b.id);
    }
    if (!base) return;
    const k2 = pos.length / 3;
    for (const p of contour) {
      pos.push(p.x, base, -p.y);
      nor.push(0, -1, 0);
      wall.push(0, -1, h, seed);
    }
    for (const f of faces) {
      idx.push(k2 + f[0], k2 + f[2], k2 + f[1]);
      tri.push(b.id);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aWall', new THREE.Float32BufferAttribute(wall, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return { geometry: g, tri };
}

function buildingMaterial(look) {
  const mat = new THREE.MeshStandardMaterial({ color: look.wall, roughness: 0.82, metalness: 0 });
  const uniforms = {
    uGlass: { value: new THREE.Color(look.glass) },
    uNavy: { value: new THREE.Color('#1e2f5e') },
    uGold: { value: new THREE.Color('#e3a72b') },
    uRoof: { value: new THREE.Color(look.roof) },
    uBands: { value: look.bands },
    uLitShare: { value: look.litShare },
    uNight: { value: 0 },
    uWarm: { value: new THREE.Color('#ffcf8a').multiplyScalar(look.glow) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aWall;\nvarying vec4 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vWall; uniform vec3 uGlass, uNavy, uGold, uRoof, uWarm; uniform float uBands, uLitShare, uNight;
        float winLit = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float roof = step(vWall.y, -0.5);
          float H = vWall.z;
          float fy = fract(vWall.y / ${FLOOR.toFixed(1)});
          float fl = floor(vWall.y / ${FLOOR.toFixed(1)});
          float col = floor(vWall.x / 2.6);
          float fx = fract(vWall.x / 2.6);
          float top = H - mix(0.5, 1.4, uBands);
          float win = step(0.34, fy) * step(fy, 0.8) * step(0.1, fx) * step(fx, 0.9) * step(vWall.y, top) * step(1.0, vWall.y) * (1.0 - roof);
          float band = uBands * step(H - 1.1, vWall.y) * (1.0 - roof);
          float gold = uBands * step(H - 1.32, vWall.y) * step(vWall.y, H - 1.1) * (1.0 - roof);
          vec3 c = mix(diffuseColor.rgb, uGlass, win);
          c = mix(c, uNavy, band);
          c = mix(c, uGold, gold);
          float joint = (1.0 - roof) * (1.0 - step(0.012, fract(vWall.x / 6.0))) * (1.0 - win);
          c = mix(c, c * 0.8, joint);
          c = mix(c, vec3(0.70, 0.69, 0.66), (1.0 - roof) * step(vWall.y, 0.55));
          c *= mix(0.74, 1.0, smoothstep(0.0, 1.6, vWall.y) + roof);
          diffuseColor.rgb = mix(c, uRoof, roof);
          float r = fract(sin(dot(vec3(fl, col, vWall.w), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          winLit = win * step(1.0 - uLitShare, r) * (0.6 + 0.4 * fract(r * 13.7));
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uWarm * winLit * uNight;');
  };
  mat.userData.uniforms = uniforms;
  return mat;
}

export function buildBuildings(scene, site) {
  const canopies = driveThrough(site);
  const overBooths = boothCanopies(site, canopies);
  const plaza = site.buildings.filter((b) => b.in_plaza && !overBooths.has(b.id));
  const looks = [{ list: plaza, look: { wall: '#fdf9f0', glass: '#34465f', roof: '#e4e5e6', bands: 1, litShare: 0.7, glow: 2.2 } }];
  const meshes = [];
  for (const { list, look } of looks) {
    if (!list.length) continue;
    const { geometry, tri } = extrude(list, canopies);
    const mesh = new THREE.Mesh(geometry, buildingMaterial(look));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.triOwner = tri;
    mesh.userData.pick = { kind: 'building' };
    scene.add(mesh);
    meshes.push(mesh);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), new THREE.LineBasicMaterial({ color: '#1f2a44', transparent: true, opacity: 0.8 }));
    scene.add(edges);
  }
  const columns = plaza.filter((b) => canopies.has(b.id)).flatMap((b) => columnSpots(b, site).map(([x, y]) => new THREE.BoxGeometry(0.6, canopyBase(b), 0.6).translate(x, canopyBase(b) / 2, -y)));
  if (columns.length) {
    const mesh = new THREE.Mesh(mergeGeometries(columns), new THREE.MeshStandardMaterial({ color: '#e9e6df', roughness: 0.7 }));
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  const solid = plaza.filter((b) => !canopies.has(b.id));
  if (solid.length) {
    scene.add(groundShade(solid));
    const mapped = solid.filter((b) => b.osm_id); // traced blocks never take the entrance
    const main = (mapped.length ? mapped : solid).reduce((a, b) => (Math.abs(polygonArea(b.outline)) > Math.abs(polygonArea(a.outline)) ? b : a));
    scene.add(entrance(main));
  }
  const named = plaza.filter((b) => b.name).map((b) => ({ b, at: centroid(b.outline), h: Math.max(3, b.height_m || 8) }));
  return {
    meshes,
    named,
    canopies,
    setNight(level) {
      for (const m of meshes) m.material.userData.uniforms.uNight.value = level;
    },
  };
}

// A soft dark band on the ground around each footprint: a cheap ambient-occlusion contact.
function groundShade(list) {
  const pos = [], col = [], idx = [];
  for (const b of list) {
    let pts = b.outline;
    if (polygonArea(pts) < 0) pts = [...pts].reverse();
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 0.01) continue;
      const nx = (y1 - y0) / L, ny = -(x1 - x0) / L, w = 2.6;
      const k = pos.length / 3;
      pos.push(x0, 0.05, -y0, x1, 0.05, -y1, x1 + nx * w, 0.05, -(y1 + ny * w), x0 + nx * w, 0.05, -(y0 + ny * w));
      col.push(0, 0, 0, 0.32, 0, 0, 0, 0.32, 0, 0, 0, 0, 0, 0, 0, 0);
      idx.push(k, k + 2, k + 1, k, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  return m;
}

// A glass entrance with a navy canopy on the middle of the main building's longest wall.
function entrance(b) {
  let pts = b.outline;
  if (polygonArea(pts) < 0) pts = [...pts].reverse();
  let best = 0, bi = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    const L = Math.hypot(x1 - x0, y1 - y0);
    if (L > best) { best = L; bi = i; }
  }
  const [x0, y0] = pts[bi], [x1, y1] = pts[(bi + 1) % pts.length];
  const ang = Math.atan2(y1 - y0, x1 - x0);
  const H = Math.max(3, b.height_m || 7);
  const w = Math.min(16, best * 0.35), h = Math.min(H - 0.5, 4.4);
  const g = new THREE.Group();
  g.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
  g.rotation.y = ang;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, 1.4), new THREE.MeshStandardMaterial({ color: '#5f86a8', roughness: 0.08, metalness: 0.6, emissive: '#ffd9a0', emissiveIntensity: 0 }));
  glass.position.set(0, h / 2, 0.7);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 3, 0.35, 3.4), new THREE.MeshStandardMaterial({ color: '#1e2f5e', roughness: 0.5 }));
  roof.position.set(0, h + 0.3, 1.5);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 3.02, 0.1, 3.42), new THREE.MeshStandardMaterial({ color: '#e3a72b', roughness: 0.4 }));
  trim.position.set(0, h + 0.1, 1.5);
  for (const o of [glass, roof]) o.castShadow = true;
  g.add(glass, roof, trim);
  g.userData.glass = glass.material;
  windowGlassExtra.push(glass.material);
  return g;
}

export const windowGlassExtra = [];
