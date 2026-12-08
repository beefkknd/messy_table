// The world around the truck: pieces of coast kept from 4.6 km behind to 6 km ahead (full detail within about 1 km
// behind and 1.5 km ahead), the roadside things, the sea. The render origin follows the truck in whole 1280 m steps
// (a floating origin), so vertices and shadow lookups stay small numbers however long the drive; each piece keeps its
// vertices relative to its own start.
import * as THREE from 'three';
import { createRoad } from './road.js';
import { createChunk, buildChunk, FINE, COARSE, S_WRAP } from './chunks.js';
import { groundMaterial } from './ground-mat.js';
import { createProps, UNIT } from './props.js';

const BLOCK = COARSE.len; // 256 m: one far piece, or four near ones
const FINE_BACK = 1024, FINE_AHEAD = 1536, BACK = 4608, AHEAD = 6144; // the far ends melt into the haze (ground-mat.js EDGE)
const STEP = 1280; // the origin moves in steps of this (every world tile divides it, and 4/5, 3/5 of it: see ocean.js)

export function createWorld({ noise, models }) {
  const road = createRoad();
  const ground = groundMaterial(noise);
  const group = new THREE.Group();
  const props = createProps({ road, models, noise });
  group.add(props.group);
  const pool = { fine: [], coarse: [] }, blocks = new Map();
  const origin = { x: 0, z: 0 };
  let built = 0;

  function chunk(lod) {
    const p = lod.fine ? pool.fine : pool.coarse;
    if (p.length) return p.pop();
    const c = createChunk(ground.material);
    c.mesh.layers.enable(3); // seen by the shore field
    group.add(c.mesh);
    return c;
  }
  function free(c) {
    if (!c) return;
    c.mesh.visible = false;
    c.ready = false;
    (c.lod.fine ? pool.fine : pool.coarse).push(c);
  }
  function make(lod, s0) {
    const c = chunk(lod);
    buildChunk(c, road, s0, lod);
    c.mesh.position.set(c.ox - origin.x, 0, c.oz - origin.z);
    c.mesh.updateMatrixWorld();
    built++;
    return c;
  }

  function want(b, sT) {
    const s0 = b * BLOCK, s1 = s0 + BLOCK;
    if (s1 <= sT - BACK || s0 >= sT + AHEAD) return null;
    const f0 = Math.floor((sT - FINE_BACK) / BLOCK) * BLOCK, f1 = Math.ceil((sT + FINE_AHEAD) / BLOCK) * BLOCK;
    return s0 >= f0 && s1 <= f1 ? 'fine' : 'coarse';
  }

  // Keep the pieces right for a truck at sT, building at most `budget` this call (nearest first). A block swaps
  // detail only once its new pieces are all built, in one frame, so there is never a gap or a double surface.
  function sync(sT, budget = Infinity) {
    road.ensure(sT + AHEAD + BLOCK);
    let n = 0;
    const b0 = Math.floor((sT - BACK) / BLOCK) - 1, b1 = Math.ceil((sT + AHEAD) / BLOCK) + 1;
    for (const b of [...blocks.keys()]) {
      if (want(b, sT)) continue;
      const B = blocks.get(b);
      B.fine.forEach(free);
      free(B.coarse);
      blocks.delete(b);
    }
    const order = [];
    for (let b = b0; b <= b1; b++) if (want(b, sT)) order.push(b);
    order.sort((a, c) => Math.abs((a + 0.5) * BLOCK - sT - 200) - Math.abs((c + 0.5) * BLOCK - sT - 200));
    for (const b of order) {
      const w = want(b, sT);
      if (!blocks.has(b)) blocks.set(b, { fine: [null, null, null, null], coarse: null, shown: null });
      const B = blocks.get(b);
      if (B.shown === w) continue;
      if (w === 'fine') {
        for (let k = 0; k < 4 && n < budget; k++) if (!B.fine[k]) { B.fine[k] = make(FINE, b * BLOCK + k * FINE.len); n++; }
        if (B.fine.every(Boolean)) {
          B.fine.forEach((c) => (c.mesh.visible = true));
          free(B.coarse);
          B.coarse = null;
          B.shown = 'fine';
        }
      } else {
        if (!B.coarse && n < budget) { B.coarse = make(COARSE, b * BLOCK); n++; }
        if (B.coarse) {
          B.coarse.mesh.visible = true;
          B.fine.forEach(free);
          B.fine = [null, null, null, null];
          B.shown = 'coarse';
        }
      }
    }
    const u0 = Math.floor((sT - 3072) / UNIT), u1 = Math.floor((sT + AHEAD) / UNIT);
    const n0 = Math.floor((sT - 700) / UNIT), n1 = Math.floor((sT + 1300) / UNIT);
    n += props.sync(u0, u1, n0, n1, origin, budget === Infinity ? Infinity : Math.max(0, Math.min(2, budget - n)));
    return n;
  }

  // move the origin to the 1024 m step nearest the truck; returns the shift (or null)
  function recentre(wx, wz) {
    const nx = Math.round(wx / STEP) * STEP, nz = Math.round(wz / STEP) * STEP;
    if (nx === origin.x && nz === origin.z) return null;
    const dx = nx - origin.x, dz = nz - origin.z;
    origin.x = nx;
    origin.z = nz;
    for (const B of blocks.values()) for (const c of [...B.fine, B.coarse]) if (c) { c.mesh.position.x -= dx; c.mesh.position.z -= dz; c.mesh.updateMatrixWorld(); }
    props.shift(dx, dz);
    return { dx, dz };
  }

  return {
    road, group, ground, props, origin, sync, recentre,
    get built() { return built; },
    get pieces() { let f = 0, c = 0; for (const B of blocks.values()) { if (B.shown === 'fine') f += 4; if (B.shown === 'coarse') c++; } return { fine: f, coarse: c }; },
    tick(t, sT) {
      ground.uniforms.uTime.value = t;
      ground.uniforms.uTruckS.value = sT % S_WRAP;
      props.uniforms.uTruckS.value = sT % S_WRAP;
    },
  };
}
