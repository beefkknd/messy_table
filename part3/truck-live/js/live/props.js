// What stands along the coast, placed by rule for each 64 m stretch from a seed of its own (so a stretch always gets
// the same trees, rocks and islands), drawn instanced. Trees, scrub, rocks and islands are the Blender models
// (coast-models.js) in levels of detail (lod-kinds.js); posts and signs are small shapes built in code (prop-shapes.js).
// A stretch takes slots when it comes into range and gives them back when it leaves. Things far down the road grow in
// from nothing over a few hundred metres where they are a pixel or two (scrub much nearer than trees), so nothing
// appears in plain sight.
import * as THREE from 'three';
import * as S from './prop-shapes.js';
import { createLodKind, lodMaterials } from './lod-kinds.js';
import { rowAt } from './profile.js';
import { rng, hash1 } from './noise.js';
import { S_WRAP } from './chunks.js';

export const UNIT = 64;

// uEye: the viewing camera (not cameraPosition: in the shadow pass that is the sun's camera)
function fadePatch(m, uniforms, near, clear, key) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aS; uniform float uTruckS; uniform vec3 uEye;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float pS = mod(aS - uTruckS + ${S_WRAP / 2}., ${S_WRAP}.) - ${S_WRAP / 2}.;
        transformed *= ${near ? '1. - max(smoothstep(900., 1250., pS), smoothstep(450., 650., -pS))' : '1. - max(smoothstep(4600., 5600., pS), smoothstep(2300., 2900., -pS))'};
        ${clear ? '// a camera on the slope never looks out through a bush (nor sees its shadow)\n        transformed *= smoothstep(3., 8., distance((modelMatrix * instanceMatrix[3]).xyz, uEye));' : ''}`);
  };
  m.customProgramCacheKey = () => `live-prop-${key}-${near ? 1 : 0}-${clear ? 1 : 0}`;
  return m;
}
function fadeMaterial(params, uniforms, near, clear = false) {
  return fadePatch(new THREE.MeshStandardMaterial(params), uniforms, near, clear, params.map ? 'map' : 'std');
}

// model kinds: name -> variants in the GLB, instance cap per variant, levels' switch distances (m per metre of size)
const MODELS = {
  cypress: { variants: ['cypress_a', 'cypress_b', 'cypress_c'], cap: 400, to: [55, 420], shadow: [true, true, false], trees: true },
  pine: { variants: ['pine_a', 'pine_b'], cap: 500, to: [55, 420], shadow: [true, true, false], trees: true },
  scrub: { variants: ['scrub_a', 'scrub_b'], cap: 1900, to: [26], shadow: [true, false], near: true, clear: true },
  rock: { variants: ['rock_a', 'rock_b', 'rock_c', 'rock_d'], cap: 700, to: [16, 70], shadow: [true, true, false], shore: true, clear: true, solid: 'rock' },
  isle: { variants: ['isle_stack', 'isle_twin', 'isle_islet'], cap: 60, to: [22, 110], shadow: [false, false, false], shore: true, solid: 'rock' },
};

export function createProps({ road, models, noise }) {
  const uniforms = { uTruckS: { value: 0 }, uEye: { value: new THREE.Vector3() }, uNoise: { value: noise } };
  const kinds = {
    pole: { parts: [[S.pole(), { vertexColors: true, roughness: 0.9 }]], cap: 400 },
    delineator: { parts: [[S.delineator(), { vertexColors: true, roughness: 0.5 }]], cap: 600, near: true },
    sign: { parts: [[S.signPost(), { vertexColors: true, roughness: 0.6, metalness: 0.4 }],
      [S.signFace(), { map: S.signTexture(), roughness: 0.45, side: THREE.DoubleSide }]], cap: 300, near: true },
    chevron: { parts: [[S.chevronPost(), { vertexColors: true, roughness: 0.6, metalness: 0.4 }],
      [S.chevronFace(), { map: S.chevronTexture(), roughness: 0.45, side: THREE.DoubleSide }]], cap: 500, near: true },
  };
  const group = new THREE.Group();
  for (const [name, k] of Object.entries(kinds)) {
    k.free = [];
    k.top = 0;
    k.aS = new THREE.InstancedBufferAttribute(new Float32Array(k.cap), 1);
    k.meshes = k.parts.map(([geo, params]) => {
      geo.setAttribute('aS', k.aS);
      const mesh = new THREE.InstancedMesh(geo, fadeMaterial(params, uniforms, !!k.near, !!k.clear), k.cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = name;
      group.add(mesh);
      return mesh;
    });
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < k.cap; i++) for (const m of k.meshes) m.setMatrixAt(i, zero);
  }
  // the Blender models: one LOD kind per variant
  const mats = { far: lodMaterials(uniforms, models.atlas, { near: false, clear: false }), trees: lodMaterials(uniforms, models.atlas, { near: false, clear: false, seeThrough: true }),
    farClear: lodMaterials(uniforms, models.atlas, { near: false, clear: true }),
    near: lodMaterials(uniforms, models.atlas, { near: true, clear: true }) };
  const lodKinds = {};
  for (const [kind, K] of Object.entries(MODELS)) {
    const m = K.near ? mats.near : K.clear ? mats.farClear : K.trees ? mats.trees : mats.far;
    lodKinds[kind] = K.variants.map((v) => {
      const lods = models.models[v].map((L, k) => ({ parts: { solid: L.solid, leaf: L.leaf }, to: K.to[k] ?? Infinity, shadow: K.shadow[k] }));
      const lk = createLodKind(v, lods, K.cap, m, { shore: !!K.shore, partKind: (p) => (p === 'solid' ? K.solid || 'solid' : 'leaf') });
      lk.anchors = models.anchors[v] || [];
      group.add(lk.group);
      return lk;
    });
  }
  const units = new Map(), unitsNear = new Map();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const tilt = new THREE.Quaternion(), nrm = new THREE.Vector3();
  const tmp = [0, 0, 0], fr = {};

  function take(k) {
    const i = k.free.length ? k.free.pop() : k.top < k.cap ? k.top++ : -1;
    for (const m of k.meshes) m.count = k.top;
    return i;
  }

  // ground height and frame on a stretch: rows every 2 m, linear across columns and between rows (as the mesh)
  function groundOf(rows, s0, s, d) {
    const f = (s - s0) / 2, i = Math.max(0, Math.min(rows.length - 2, Math.floor(f))), t = f - i;
    const y = (R) => {
      const D = R.D, Y = R.Y;
      if (d <= D[0]) return Y[0];
      for (let c = 1; c < D.length; c++) if (d <= D[c]) return Y[c - 1] + ((Y[c] - Y[c - 1]) * (d - D[c - 1])) / Math.max(1e-6, D[c] - D[c - 1]);
      return Y[D.length - 1];
    };
    return y(rows[i]) * (1 - t) + y(rows[i + 1]) * t;
  }

  // a stretch of road kept clear (the breakout's lab stands there): nothing is placed inside it until it is lifted
  let hole = null;
  function place(unit, kind, s, d, y, yaw, sx, sy, sz, origin, lean = null, vi = -1) {
    if (hole && s > hole.s0 && s < hole.s1 && d > hole.d0 && d < hole.d1) return;
    road.frame(s, fr);
    road.placeAt(fr, d, y, tmp);
    pv.set(tmp[0] - origin.x, tmp[1], tmp[2] - origin.z);
    q.setFromAxisAngle(up, yaw);
    if (lean) q.premultiply(tilt.setFromUnitVectors(up, lean));
    m4.compose(pv, q, sc.set(sx, sy, sz));
    if (MODELS[kind]) return placeModel(unit, kind, s, m4, vi);
    const k = kinds[kind], i = take(k);
    if (i < 0) return;
    for (const m of k.meshes) {
      m.setMatrixAt(i, m4);
      m.instanceMatrix.needsUpdate = true;
    }
    k.aS.array[i] = s % S_WRAP;
    k.aS.needsUpdate = true;
    unit.slots.push([kind, i]);
  }
  // a model kind: the variant is picked by the instance's own hash, so a stretch always gets the same ones
  function placeModel(unit, kind, s, m, vi = -1) {
    const vs = lodKinds[kind], v = vs[vi >= 0 ? vi : Math.floor(hash1(Math.round(s * 16) + kind.length * 7919) * vs.length) % vs.length];
    const i = v.add(m, s);
    if (i >= 0) unit.slots.push([v, i]);
    return v;
  }

  // far kinds (trees, rocks, stacks, poles) over the whole window; near kinds (scrub, delineators, signs) only close
  function build(u, origin, near) {
    const s0 = u * UNIT, r = rng((near ? 0x51ed : 0x9e37) + u * 7919);
    const rows = [];
    for (let k = 0; k <= UNIT / 2; k++) rows.push(rowAt(road, s0 + k * 2));
    const unit = { u, slots: [] };
    if (near) return buildNear(u, origin, unit, rows, r, s0);
    const mid = rows[16].p;
    const heading = (s) => road.psiAt(s);
    // yaw that turns a shape's +x toward the land (-d), so the cypresses lean away from the sea wind
    const inland = (s) => {
      const p = heading(s);
      return Math.atan2(Math.cos(p), -Math.sin(p));
    };
    const at = (s) => rows[Math.min(rows.length - 1, Math.round((s - s0) / 2))].p;
    const put = (kind, s, d, sink, yaw, sx, sy, sz, lean, vi) => place(unit, kind, s, d, groundOf(rows, s0, s, d) - sink, yaw, sx, sy, sz, origin, lean, vi);
    const topD = (p) => p.topD;
    const shore = (p) => p.edge + p.run;

    // the ground's up direction at (s, d), from the stretch's rows: rocks sit into the slope, not on a level
    const leanAt = (s, d, k = 1) => {
      const e = 1.2, gx = groundOf(rows, s0, s, d + e) - groundOf(rows, s0, s, d - e), gs = groundOf(rows, s0, Math.min(s + e, s0 + UNIT), d) - groundOf(rows, s0, Math.max(s - e, s0), d);
      const p = heading(s), nx = Math.sin(p), nz = Math.cos(p), fx = Math.cos(p), fz = -Math.sin(p);
      // normal = up - slope across (along the road's right) - slope along
      return nrm.set(-(gx / (2 * e)) * nx * k - (gs / (2 * e)) * fx * k, 1, -(gx / (2 * e)) * nz * k - (gs / (2 * e)) * fz * k).normalize();
    };
    // sunk by a share of its height and more on a steep slope (the ground between rows is the mesh's triangles, not a
    // smooth surface, and a leaning stone's uphill side must not hang in the air)
    const fall = (s, d, e) => Math.abs(groundOf(rows, s0, s, d + e) - groundOf(rows, s0, s, d - e)) / (2 * e);
    const rock = (s, d, w, flat = 0.75) => {
      const sx = w * (0.8 + r() * 0.5), sy = w * (0.5 + r() * 0.5) * flat, sz = w * (0.8 + r() * 0.4);
      if (fall(s, d, 0.6 * sx) > 1.4) return; // no loose stone stays on a face this steep
      // the slope's share capped at a third of its height, so a big stone on a steep face still stands out of it
      const g = groundOf(rows, s0, s, d), sink = 0.28 * sy + Math.min(0.22 * Math.min(1.5, fall(s, d, 0.6 * sx)) * sx, 0.33 * sy);
      // in the surf its top always clears the water (its foot is lost in the sea anyway)
      put('rock', s, d, g - Math.max(g - sink, -0.2 * sy), r() * 6.28, sx, sy, sz, leanAt(s, d, 0.7).clone());
    };

    // cypresses on the sea bluff (more at turnouts) and scattered up the hills
    const nC = Math.floor(r() * 2.2 + mid.turn * 3);
    for (let k = 0; k < nC; k++) {
      const s = s0 + r() * UNIT, p = at(s), d = p.pave + 2.5 + r() * (p.bluff + 0.12 * p.run);
      const w = 0.7 + r() * 0.5;
      put('cypress', s, d, 0.4, inland(s) + (r() - 0.5) * 0.5, w, w * (0.85 + r() * 0.3), w);
    }
    for (let k = 0; k < 3; k++) {
      if (r() > 0.55) continue;
      const s = s0 + r() * UNIT, p = at(s), d = topD(p) - 4 - r() * r() * 260, w = 0.6 + r() * 0.6;
      put(r() < 0.5 ? 'cypress' : 'pine', s, d, 0.5, inland(s) + (r() - 0.5) * 1.2, w, w, w);
    }
    // Monterey pines down the canyons
    if (mid.valley > 0.35) {
      const n = Math.floor(3 + 8 * mid.valley * r());
      for (let k = 0; k < n; k++) {
        const s = s0 + r() * UNIT, p = at(s), d = topD(p) - 3 - r() * 140, h = 0.75 + r() * 0.45;
        put('pine', s, d, 0.6, inland(s) + (r() - 0.5) * 1.6, h, h, h);
      }
    }
    // rocks on the slope, boulders at the foot of the sea cliff and in the surf
    for (let k = 0; k < 7; k++) {
      const s = s0 + r() * UNIT, p = at(s), t = 0.3 + r() * 0.75, d = p.edge + t * p.run;
      rock(s, d, (t > 0.95 ? 1.6 : 0.5) + r() * (t > 0.95 ? 3 : 1.4));
    }
    for (let k = 0; k < 3; k++) {
      const s = s0 + r() * UNIT, p = at(s), d = shore(p) - 4 + r() * 22;
      rock(s, d, 1.4 + r() * 3);
    }
    // a boulder fallen from the cut now and then, at its foot; outcrops on the hills
    if (r() < 0.3) {
      const s = s0 + r() * UNIT, p = at(s);
      rock(s, p.footD + 0.4, 0.7 + r() * 0.6, 0.9);
    }
    for (let k = 0; k < 2; k++) {
      const s = s0 + r() * UNIT, p = at(s);
      rock(s, p.topD - 6 - r() * 90, 1.5 + r() * 2.5, 0.6);
    }
    // islands: stacks just off the cliffs now and then, and further out islets and stacks dotted across the sea
    const isle = (s, d, w, vi = -1) => {
      const yaw = r() * 6.28, sx = w * (0.85 + r() * 0.3), sy = w * (0.8 + r() * 0.5), sz = w * (0.85 + r() * 0.3);
      const v = put('isle', s, d, groundOf(rows, s0, s, d) + 1.2, yaw, sx, sy, sz, null, vi);
      if (!v || !v.anchors.length || r() > 0.6) return;
      // a wind-bent cypress on top
      const a = v.anchors[Math.floor(r() * v.anchors.length)], c = Math.cos(yaw), sn = Math.sin(yaw);
      road.frame(s, fr);
      road.placeAt(fr, d, 0, tmp);
      const x = tmp[0] + c * a[0] * sx + sn * a[2] * sz, z = tmp[2] - sn * a[0] * sx + c * a[2] * sz, w2 = 0.45 + r() * 0.3;
      m4.compose(pv.set(x - origin.x, -1.2 + a[1] * sy - 0.4, z - origin.z), q.setFromAxisAngle(up, inland(s) + (r() - 0.5) * 0.6), sc.set(w2, w2, w2));
      placeModel(unit, 'cypress', s + 0.37, m4);
    };
    if (hash1(u * 31 + 7) < 0.2) {
      const s = s0 + r() * UNIT, p = at(s);
      isle(s, shore(p) + 30 + r() * 140, 0.9 + r() * 0.7);
    }
    if (hash1(u * 53 + 11) < 0.1) {
      const s = s0 + r() * UNIT, p = at(s);
      isle(s, shore(p) + 250 + r() * r() * 1600, 1 + r() * 1.1, r() < 0.55 ? 2 : -1); // more often a low islet out there
    }
    // utility poles along the land side in some stretches
    if (hash1(Math.floor(u / 6) * 13 + 3) < 0.55) {
      for (const f of [0.2, 0.95]) {
        const s = s0 + f * UNIT;
        put('pole', s, -3.6 - 3.0, 0.2, heading(s) + 0.05 * (r() - 0.5), 1, 0.9 + 0.2 * r(), 1);
      }
    }
    units.set(u, unit);
    return unit;
  }

  function buildNear(u, origin, unit, rows, r, s0) {
    const heading = (s) => road.psiAt(s);
    const at = (s) => rows[Math.min(rows.length - 1, Math.round((s - s0) / 2))].p;
    const put = (kind, s, d, sink, yaw, sx, sy, sz, lean) => place(unit, kind, s, d, groundOf(rows, s0, s, d) - sink, yaw, sx, sy, sz, origin, lean);
    const topD = (p) => p.topD;
    // scrub on the slopes on both sides (never on the road cut's face), sunk by the fall of the ground under it
    for (let k = 0; k < 90; k++) {
      const s = s0 + r() * UNIT, p = at(s);
      const sea = r() < 0.25;
      const d = sea ? p.scarpD + 1 + r() * (0.5 * p.run) : topD(p) - 3 - Math.pow(r(), 1.6) * 230;
      const w = 0.45 + r() * 0.85, sx = w * (0.8 + r() * 0.5), sy = w * (0.6 + r() * 0.5), yaw = r() * 6.28;
      const y0 = groundOf(rows, s0, s, d), fall = y0 - Math.min(groundOf(rows, s0, s, d - 0.8 * sx), groundOf(rows, s0, s, d + 0.8 * sx));
      put('scrub', s, d, 0.12 * w + Math.max(0, fall), yaw, sx, sy, w);
    }
    // the cut: scrub on its brow and on the wider benches, stones on the talus at its foot; on the sea side, scrub on the
    // bluff's lip and stones fallen below its scarp
    const slopeAt = (s, d, e) => Math.min(1.5, Math.abs(groundOf(rows, s0, s, d + e) - groundOf(rows, s0, s, d - e)) / (2 * e));
    const lean = (s, d) => {
      const e = 0.6, g = groundOf(rows, s0, s, d + e) - groundOf(rows, s0, s, d - e), p = heading(s);
      return nrm.set(-(g / (2 * e)) * Math.sin(p) * 0.7, 1, -(g / (2 * e)) * Math.cos(p) * 0.7).normalize().clone();
    };
    for (let k = 0; k < 7; k++) {
      const s = s0 + r() * UNIT, p = at(s), w = 0.45 + r() * 0.6;
      put('scrub', s, p.topD - 0.4 - r() * 2.6, 0.15 * w, r() * 6.28, w, w * (0.7 + 0.4 * r()), w);
    }
    for (let k = 0; k < 6; k++) {
      const s = s0 + r() * UNIT, p = at(s), j = k & 1;
      if (p.ledgeW[j] < 0.35) continue;
      const w = 0.3 + r() * 0.3;
      put('scrub', s, p.ledges[j][0] + p.ledgeW[j] * 0.45, 0.1 * w, r() * 6.28, w, w * 0.8, w);
    }
    for (let k = 0; k < 6; k++) {
      const s = s0 + r() * UNIT, p = at(s), d = p.footD + 0.15 + r() * (p.toeD - 0.35 - p.footD - 0.15), w = 0.18 + r() * r() * 0.6;
      put('rock', s, d, 0.18 * w + 0.22 * slopeAt(s, d, 0.6 * w) * w, r() * 6.28, w, w * 0.6, w * (0.7 + 0.4 * r()), lean(s, d));
    }
    for (let k = 0; k < 4; k++) {
      const s = s0 + r() * UNIT, p = at(s);
      if (p.scarp < 1.4) continue;
      const d = p.scarpD + 0.3 + r() * 2.5, w = 0.3 + r() * 0.8;
      put('rock', s, d, 0.18 * w + 0.22 * slopeAt(s, d, 0.6 * w) * w, r() * 6.28, w, w * 0.6, w, lean(s, d));
    }
    for (let k = 0; k < 4; k++) {
      const s = s0 + r() * UNIT, p = at(s), w = 0.4 + r() * 0.5;
      put('scrub', s, p.edge - 0.4 - r() * 1.4, 0.12 * w, r() * 6.28, w, w * 0.8, w);
    }
    // where the road's cameras see them: outcrops breaking through the grass just over the cut's brow, and boulders
    // on the bluff top between the gravel and the lip
    for (let k = 0; k < 2; k++) {
      const s = s0 + r() * UNIT, p = at(s), d = p.topD - 1.2 - r() * 4, w = 0.8 + r() * 1.3;
      put('rock', s, d, 0.18 * w + Math.min(0.22 * slopeAt(s, d, 0.6 * w) * w, 0.2 * w), r() * 6.28, w, w * 0.6, w * (0.7 + 0.4 * r()), lean(s, d));
    }
    if (r() < 0.6) {
      const s = s0 + r() * UNIT, p = at(s);
      if (p.edge - p.pave > 4) {
        const d = p.pave + 2 + r() * (p.edge - p.pave - 3), w = 0.5 + r() * 0.8;
        put('rock', s, d, 0.3 * w * 0.6 + 0.22 * slopeAt(s, d, 0.6 * w) * w, r() * 6.28, w, w * 0.6, w, lean(s, d));
      }
    }
    // delineators where there is no guardrail, and along the foot of the cut on the land side
    for (const f of [0.25, 0.75]) {
      const s = s0 + f * UNIT, p = at(s);
      if (p.guard < 0.3 && p.turn < 0.2) put('delineator', s, p.pave + 0.75, 0.05, heading(s) + Math.PI / 2, 1, 1, 1);
      put('delineator', s + 8, -3.6 - 1.7, 0.05, heading(s + 8) + Math.PI / 2, 1, 1, 1);
    }
    // chevron boards round the outside of the tighter bends, every 24 m, facing the truck
    for (let x = 4; x < UNIT; x += 24) {
      const s = s0 + x, k = road.curvature(s);
      if (Math.abs(k) < 1 / 300) continue;
      const p = at(s), d = k > 0 ? p.pave + 1.1 : -3.6 - 2.3; // a left bend curls toward the land: its outside is the sea side
      put('chevron', s, d, 0, heading(s) - Math.PI / 2, k > 0 ? -1 : 1, 1, 1);
    }
    // a curve warning ahead of each bend that starts after a straight, for each direction of travel
    const kNow = road.curvature(s0 + 32), kAhead = road.curvature(s0 + 230), kBack = road.curvature(s0 - 170);
    if (Math.abs(kAhead) > 1 / 330 && Math.abs(kAhead) > 2.5 * Math.abs(kNow)) {
      const s = s0 + 32, p = at(s);
      put('sign', s, p.pave + 1.5, 0, heading(s) - Math.PI / 2, kAhead > 0 ? -1 : 1, 1, 1);
    }
    if (Math.abs(kBack) > 1 / 330 && Math.abs(kBack) > 2.5 * Math.abs(kNow)) {
      const s = s0 + 32;
      put('sign', s, -3.6 - 2.2, 0, heading(s) + Math.PI / 2, kBack < 0 ? -1 : 1, 1, 1);
    }
    unitsNear.set(u, unit);
    return unit;
  }

  function release(set, u) {
    const unit = set.get(u);
    const zero = m4.makeScale(0, 0, 0);
    for (const [kind, i] of unit.slots) {
      if (typeof kind !== 'string') { kind.remove(i); continue; }
      const k = kinds[kind];
      for (const m of k.meshes) {
        m.setMatrixAt(i, zero);
        m.instanceMatrix.needsUpdate = true;
      }
      k.free.push(i);
    }
    set.delete(u);
  }

  const allLod = Object.values(lodKinds).flat();
  return {
    group, uniforms, units, kinds, lodKinds, MODELS,
    // every model instance to its level of detail for the camera at eye (each frame)
    update(eye) { for (const k of allLod) k.update(eye); },
    // keep stretches [u0, u1] built (and the near kinds on [n0, n1]); at most `budget` builds this call
    sync(u0, u1, n0, n1, origin, budget = Infinity) {
      for (const u of [...units.keys()]) if (u < u0 || u > u1) release(units, u);
      for (const u of [...unitsNear.keys()]) if (u < n0 || u > n1) release(unitsNear, u);
      let n = 0;
      for (let u = n0; u <= n1 && n < budget; u++) if (!unitsNear.has(u)) { build(u, origin, true); n++; }
      for (let u = u0; u <= u1 && n < budget; u++) if (!units.has(u)) { build(u, origin, false); n++; }
      return n;
    },
    // keep [s0, s1] x [d0, d1] clear (rebuilding what stands there now), or null to let it fill again; stretches that change
    // are released here and built again by the next sync
    setHole(h) {
      const was = hole;
      hole = h;
      for (const r of [was, h]) {
        if (!r) continue;
        for (const set of [units, unitsNear]) for (const u of [...set.keys()]) if ((u + 1) * UNIT > r.s0 && u * UNIT < r.s1) release(set, u);
      }
    },
    // the world moved under the origin by (dx, dz): move every instance with it
    shift(dx, dz) {
      for (const k of Object.values(kinds)) {
        for (const m of k.meshes) {
          const a = m.instanceMatrix.array;
          for (let i = 0; i < k.top; i++) {
            a[i * 16 + 12] -= dx;
            a[i * 16 + 14] -= dz;
          }
          m.instanceMatrix.needsUpdate = true;
        }
      }
      for (const k of allLod) k.shift(dx, dz);
    },
  };
}
