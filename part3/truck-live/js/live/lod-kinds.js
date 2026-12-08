// Instanced models with levels of detail. Each kind keeps one list of instances (matrix, road position, size); every
// frame each instance goes to the level its distance from the camera asks for, copied into that level's instanced meshes
// (one draw per level and part). Across a band at each switch an instance is in both levels, and a screen-space dither
// splits its pixels between them (aFade), so a change of level is a cross-fade, never a pop.
// Materials: 'solid' (vertex colour), 'leaf' (alpha-tested foliage cards, shaded as a volume), 'rock' (vertex colour
// with rock detail read from the world's noise tile).
import * as THREE from 'three';
import { S_WRAP } from './chunks.js';

const BAND = 0.18; // the cross-fade band, as a fraction of the switch distance

// a camera passing through a crown sees through its nearest few metres (dithered away), not into a wall of leaves
const SEE_THROUGH = 'if (fract(dz + .618) > smoothstep(1.5, 5.5, length(vViewPosition))) discard;';

const NORMAL_NO_FLIP = THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '');

// grow-in along the road (aS), the near-camera clearance, and the level cross-fade, for the colour and the depth passes
function patch(m, U, { near, clear, kind, depth, seeThrough }) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aS, aFade; uniform float uTruckS; uniform vec3 uEye; varying float vFade;
        ${kind === 'rock' && !depth ? 'varying vec3 vRW, vRN;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float pS = mod(aS - uTruckS + ${S_WRAP / 2}., ${S_WRAP}.) - ${S_WRAP / 2}.;
        transformed *= ${near ? '1. - max(smoothstep(900., 1250., pS), smoothstep(450., 650., -pS))' : '1. - max(smoothstep(4600., 5600., pS), smoothstep(2300., 2900., -pS))'};
        ${clear ? 'transformed *= smoothstep(3., 8., distance((modelMatrix * instanceMatrix[3]).xyz, uEye));' : ''}
        vFade = aFade;
        ${kind === 'rock' && !depth ? 'vRW = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz; vRN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);' : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vFade;
        ${kind === 'rock' && !depth ? 'varying vec3 vRW, vRN; uniform sampler2D uNoise;' : ''}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        { float dz = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          if (vFade >= 0. ? dz < vFade : dz >= -vFade) discard;
          ${seeThrough && !depth ? SEE_THROUGH : ''} }`);
    if (kind === 'leaf') {
      // texels far down the mip chain average the cut-out toward its mean: lift alpha with the level, so crowns keep
      // their fill at a distance
      sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `
        { vec2 dd = max(abs(dFdx(vMapUv)), abs(dFdy(vMapUv))) * 1024.; float lv = max(log2(max(dd.x, dd.y)), 0.);
          diffuseColor.a *= 1. + .3 * lv; }
        #include <alphatest_fragment>`);
      if (!depth) {
        sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', NORMAL_NO_FLIP)
          // sunlight through the leaves: the side of a crown away from the sun glows a little, not black
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
            #if NUM_DIR_LIGHTS > 0
            reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * .22 * pow(max(-dot(normal, directionalLights[0].direction), 0.), 1.5);
            #endif`);
      }
    }
    if (kind === 'rock' && !depth) {
      // rock detail by world position, three ways by the normal (tiles divide 1280 m, so the origin steps change nothing)
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 w = pow(abs(vRN), vec3(4.)); w /= w.x + w.y + w.z;
          // each plane's axes turned by a 3-4-5 angle and a larger scale mixed in, so the noise tile's cells never line up
          // into a grid on a big face
          mat2 T = mat2(.8, .6, -.6, .8);
          vec4 a = texture(uNoise, T * vRW.zy / 4.) * w.x + texture(uNoise, T * vRW.xz / 4.) * w.y + texture(uNoise, T * vRW.xy / 4.) * w.z;
          vec4 b = texture(uNoise, T * T * vRW.zy / 1.25) * w.x + texture(uNoise, T * T * vRW.xz / 1.25) * w.y + texture(uNoise, T * T * vRW.xy / 1.25) * w.z;
          vec4 big = texture(uNoise, vRW.zy / 16.) * w.x + texture(uNoise, vRW.xz / 16.) * w.y + texture(uNoise, vRW.xy / 16.) * w.z;
          a = mix(a, big, .45);
          float tone = .7 + .45 * a.r + .3 * (b.g - .5);
          vec3 c = diffuseColor.rgb * tone;
          float up = smoothstep(.35, .8, vRN.y);
          c = mix(c, vec3(.26, .2, .12), smoothstep(.62, .75, a.a) * .5 * (1. - up));          // iron stain
          c = mix(c, vec3(.32, .31, .24), smoothstep(.6, .72, b.b) * smoothstep(.3, .7, a.g) * .7); // pale lichen
          c = mix(c, vec3(.34, .2, .08), smoothstep(.7, .78, b.a) * up * .6);                     // orange lichen on top
          c *= 1. - .35 * smoothstep(.55, .3, b.r) * (1. - up);                                     // pits and joints
          diffuseColor.rgb = c;
        }`);
    }
  };
  m.customProgramCacheKey = () => `live-lod-${kind}-${near ? 1 : 0}-${clear ? 1 : 0}-${depth ? 1 : 0}-${seeThrough ? 1 : 0}`;
  return m;
}

export function lodMaterials(U, atlas, opts) {
  const make = (kind) => {
    // leaves: alpha to coverage over the image chain's 4x MSAA, so the cut-outs' edges are soft and hold still as the camera moves
    const p = kind === 'leaf' ? { map: atlas, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.85, vertexColors: true }
      : { vertexColors: true, roughness: kind === 'rock' ? 0.88 : 0.9 };
    const m = patch(new THREE.MeshStandardMaterial(p), U, { ...opts, kind });
    const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, ...(kind === 'leaf' ? { map: atlas, alphaTest: 0.5, side: THREE.DoubleSide } : {}) });
    return [m, patch(d, U, { ...opts, kind, depth: true })];
  };
  return { solid: make('solid'), leaf: make('leaf'), rock: make('rock') };
}

// lods: [{ parts: { solid, leaf } (geometries), to: switch distance (m, times the instance's size), shadow }], the last
// level's `to` is Infinity. partKind maps a part name to a material kind.
export function createLodKind(name, lods, cap, mats, { shore = false, partKind = (p) => p } = {}) {
  const M = new Float32Array(cap * 16), S = new Float32Array(cap), Z = new Float32Array(cap), used = new Uint8Array(cap);
  const free = [];
  let top = 0;
  const group = new THREE.Group();
  const levels = lods.map((L, k) => {
    const aS = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1), aFade = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    aS.setUsage(THREE.DynamicDrawUsage);
    aFade.setUsage(THREE.DynamicDrawUsage);
    const meshes = Object.entries(L.parts).filter(([, g]) => g).map(([part, geo]) => {
      geo.setAttribute('aS', aS);
      geo.setAttribute('aFade', aFade);
      const [mat, depth] = mats[partKind(part)];
      const mesh = new THREE.InstancedMesh(geo, mat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = L.shadow !== false;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      mesh.name = `${name}-lod${k}-${part}`;
      if (shore) mesh.layers.enable(3);
      group.add(mesh);
      return mesh;
    });
    return { to: L.to, aS, aFade, meshes, n: 0 };
  });

  function put(L, i, fade) {
    const j = L.n++;
    for (const m of L.meshes) m.instanceMatrix.array.set(M.subarray(i * 16, i * 16 + 16), j * 16);
    L.aS.array[j] = S[i];
    L.aFade.array[j] = fade;
  }

  return {
    name, group, levels,
    get count() { let n = 0; for (let i = 0; i < top; i++) n += used[i]; return n; },
    // a slot for a new instance (or -1 when full)
    add(m4, s) {
      const i = free.length ? free.pop() : top < cap ? top++ : -1;
      if (i < 0) return -1;
      m4.toArray(M, i * 16);
      S[i] = s % S_WRAP;
      const e = m4.elements;
      Z[i] = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
      used[i] = 1;
      return i;
    },
    remove(i) { used[i] = 0; free.push(i); },
    position(i, out) { return out.set(M[i * 16 + 12], M[i * 16 + 13], M[i * 16 + 14]); },
    shift(dx, dz) { for (let i = 0; i < top; i++) { M[i * 16 + 12] -= dx; M[i * 16 + 14] -= dz; } },
    // sort every instance into its level for a camera at eye
    update(eye) {
      for (const L of levels) L.n = 0;
      const last = levels.length - 1;
      for (let i = 0; i < top; i++) {
        if (!used[i]) continue;
        const dx = M[i * 16 + 12] - eye.x, dy = M[i * 16 + 13] - eye.y, dz = M[i * 16 + 14] - eye.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / Z[i];
        let k = 0;
        for (; k < last; k++) {
          const T = levels[k].to, b = T * BAND;
          if (d < T - b / 2) { put(levels[k], i, 0); break; }
          if (d < T + b / 2) {
            const t = (d - (T - b / 2)) / b;
            put(levels[k], i, t);
            put(levels[k + 1], i, -t);
            break;
          }
        }
        if (k === last) put(levels[last], i, -1);
      }
      for (const L of levels) {
        for (const m of L.meshes) {
          m.count = L.n;
          m.visible = L.n > 0;
          if (L.n) {
            m.instanceMatrix.clearUpdateRanges();
            m.instanceMatrix.addUpdateRange(0, L.n * 16);
            m.instanceMatrix.needsUpdate = true;
          }
        }
        if (L.n) for (const a of [L.aS, L.aFade]) { a.clearUpdateRanges(); a.addUpdateRange(0, L.n); a.needsUpdate = true; }
      }
    },
  };
}
