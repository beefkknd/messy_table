// A truck in service: road spray low on the skirt, wheels and mud flaps, dust pulled onto the rear doors by the wake,
// run-off streaks down the trailer's ribbed sides, scuffed box corners, brake dust in the rims, dusty tyre walls, and
// smudges that vary the gloss of paint and chrome. The GLB has no UVs, so the masks come from where each point sits
// on the parked truck (a rest position stored per vertex once at load), its rest normal, the baked occlusion at that
// rest point (sheltered corners collect grime) and a small 3D noise texture baked once on the GPU. Dirt belongs to the
// part: a door carries its grime when it swings open. Per pixel this is two texture reads and some arithmetic.
// Masks decide where, materials decide what: after the rover's bake_masks / assemble4 and common Substance practice;
// noise baked once instead of computed per pixel after Leon Lin's Mont-Saint-Michel rule (research/kb cards).
import * as THREE from 'three';
import { WebGL3DRenderTarget } from 'three';
import { AO_GLSL } from './look-ao.js';

export const KIND = { none: 0, paint: 1, trailer: 2, chrome: 3, rim: 4, tyre: 5, dark: 6, glass: 7, rail: 8 };
export const KIND_OF = { paint: 1, 'trailer-paint': 2, 'tape-red': 2, 'tape-white': 2, 'veh-chrome': 3, 'veh-wheels': 4, 'veh-tires': 5,
  'veh-body-black': 6, 'veh-trim': 6, 'cab-engine': 6, 'veh-lamp-housing': 6, 'veh-plate': 6, 'veh-windows': 7, 'load-wood': 8 };

// 64^3 tileable value-noise fbm, four scales in RGBA (about 2, 4, 8, 16 features across a tile); hash after Inigo Quilez
export function bakeNoise(renderer) {
  const N = 64, rt = new WebGL3DRenderTarget(N, N, N, { depthBuffer: false });
  Object.assign(rt.texture, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uZ: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform float uZ;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float vnoise(vec3 x, float per) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        #define H(o) hash(mod(i + o, per))
        return mix(mix(mix(H(vec3(0,0,0)), H(vec3(1,0,0)), f.x), mix(H(vec3(0,1,0)), H(vec3(1,1,0)), f.x), f.y),
                   mix(mix(H(vec3(0,0,1)), H(vec3(1,0,1)), f.x), mix(H(vec3(0,1,1)), H(vec3(1,1,1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p, float per) { float s = 0.0, a = 0.5, w = 0.0;
        for (int o = 0; o < 3; o++) { s += a * vnoise(p * per, per); w += a; a *= 0.5; per *= 2.0; } return s / w; }
      void main() {
        vec3 p = vec3(gl_FragCoord.xy, uZ + 0.5) / ${N}.0;
        gl_FragColor = vec4(fbm(p, 2.0), fbm(p + 0.31, 4.0), fbm(p + 0.57, 8.0), fbm(p + 0.79, 16.0));
      }`,
    depthTest: false, depthWrite: false,
  }));
  quad.frustumCulled = false;
  const scene = new THREE.Scene().add(quad), cam = new THREE.Camera(), was = renderer.getRenderTarget();
  for (let z = 0; z < N; z++) {
    quad.material.uniforms.uZ.value = z;
    renderer.setRenderTarget(rt, z);
    renderer.render(scene, cam);
  }
  renderer.setRenderTarget(was);
  quad.geometry.dispose();
  quad.material.dispose();
  return rt.texture;
}

// Store each vertex's parked (rest) world position as attribute aRest. w carries the part: its fraction is a per-part
// seed, +1 marks a tractor part, +2 more a part inside the cab (seats, bunk); w is negative where the face is inside
// the closed trailer (decided here, once, per triangle by isInside(centre, normal)): road dirt is for outside faces.
export const PART = { tractor: 1, interior: 3 };
export function storeRest(mesh, seed, isInside = () => false, part = 0) {
  // an indexed mesh whose triangles disagree at a shared vertex (a slab's inside face and its edge sharing a corner)
  // cannot carry a per-triangle verdict per vertex: give those meshes their own vertices per triangle first
  if (mesh.geometry.index && splitVerdicts(mesh, isInside)) mesh.geometry = mesh.geometry.toNonIndexed();
  const pos = mesh.geometry.attributes.position, out = new Float32Array(pos.count * 4);
  const v = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Vector3(), w = part + 0.05 + 0.9 * seed;
  // triangles as vertex triples (indexed or not); a vertex is shared only across a smooth surface, so one triangle's
  // verdict holds for its vertices
  const index = mesh.geometry.index, count = index ? index.count : pos.count, at = (j) => (index ? index.getX(j) : j);
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    out.set([v.x, v.y, v.z, w], i * 4);
  }
  // the triangle's own normal from its corners (winding), not the vertex normals: those are smoothed across the
  // corners of a box and would tip a face toward the wrong side
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  for (let i = 0; i + 2 < count; i += 3) {
    p0.fromArray(out, at(i) * 4);
    p1.fromArray(out, at(i + 1) * 4);
    p2.fromArray(out, at(i + 2) * 4);
    c.copy(p0).add(p1).add(p2).divideScalar(3);
    n.subVectors(p1, p0).cross(v.subVectors(p2, p0));
    if (n.lengthSq() < 1e-14) continue;
    n.normalize();
    if (isInside(c, n)) for (let j = i; j < i + 3; j++) out[at(j) * 4 + 3] = -w;
  }
  mesh.geometry.setAttribute('aRest', new THREE.BufferAttribute(out, 4));
}

function splitVerdicts(mesh, isInside) {
  const pos = mesh.geometry.attributes.position, index = mesh.geometry.index, seen = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i + 2 < index.count; i += 3) {
    a.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(pos, index.getX(i + 1)).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(pos, index.getX(i + 2)).applyMatrix4(mesh.matrixWorld);
    n.subVectors(b, a).cross(m.subVectors(c, a));
    if (n.lengthSq() < 1e-14) continue;
    const verdict = isInside(m.copy(a).add(b).add(c).divideScalar(3), n.normalize());
    for (let j = i; j < i + 3; j++) {
      const k = index.getX(j);
      if (seen.has(k) && seen.get(k) !== verdict) return true;
      seen.set(k, verdict);
    }
  }
  return false;
}

// For a closed body (the trailer box, the cab): a face is inside when a step of 0.35 m along its normal lands in the
// body's interior (the box less 10 cm all round). Corner vertices alone cannot tell, hence per triangle.
export function insideOf(box) {
  const room = box.clone().expandByScalar(-0.1), p = new THREE.Vector3();
  return (c, n) => room.containsPoint(p.copy(c).addScaledVector(n, 0.35));
}

// per kind: how dirt changes colour (c), extra roughness (wRough) and how much clear coat survives (wCoat)
const KINDS = `
  vec3 DUST = vec3(0.21, 0.185, 0.15), GRIME = vec3(0.10, 0.085, 0.068);
  float h = rp.y;
  vec4 nM = texture(uNoise, rp * 0.6 + seed * 1.7);                                 // medium: 40 cm .. 10 cm
  vec4 nF = texture(uNoise, rp * 3.2 + seed * 3.1 + (nM.rgb - 0.5) * 1.3);          // fine: a few cm, warped so its 30 cm tile never shows
  float speck = ss(0.36, 0.76, nF.a + (nF.b - 0.5) * 0.5);                          // flecks, soft
  float mott = (nM.g - 0.5) * 1.2 + (nA.g - 0.5) * 0.6;                             // patchiness, about -0.5..0.5
  #if SH_KIND == 1
    vec2 arch = vec2(rp.x - 2.78, h - 0.51);
    float spray = ss(1.3, 0.6, length(arch)) * (arch.x < 0.0 ? 1.0 : 0.35);       // thrown up behind the front wheel
    float low = ss(1.35, 0.35, h + mott * 0.5);
    float dirt = clamp(low * 0.75 + spray * 0.6, 0.0, 1.0) * (0.8 + 0.4 * (nM.g - 0.5)) + (1.0 - aoRest) * 0.25;
    float chip = ss(0.77, 0.79, texture(uNoise, rp * 5.5 + seed * 2.3 + (nM.rgb - 0.5)).a + 0.25 * (nM.b - 0.5)) * ss(1.3, 0.6, h); // stone chips: few, small
    float top = ss(0.65, 0.95, rn.y) * ss(0.35, 0.7, nA.r + 0.35 * (nM.r - 0.5)) * 0.22; // a broad film, no fine pattern
    // dust on paint is a tan-grey film of limited strength: it never pales the panel towards the backdrop
    c = mix(c, vec3(0.115, 0.1, 0.082), clamp(dirt * 0.4 + top, 0.0, 0.38));
    c = mix(c, vec3(0.085, 0.085, 0.09), chip * 0.85); // grey primer, not white
    wRough = dirt * 0.35 + top * 0.3 + chip * 0.45 + (nM.r - 0.5) * 0.12;
    wCoat = 1.0 - clamp(dirt * 1.4 + top + chip, 0.0, 1.0);
  #elif SH_KIND == 2
    // road film: a soft haze densest at the bottom edge, fading out upward, heavier behind each set of wheels
    float behind = max(ss(uSpray.x + 0.3, uSpray.x - 0.5, rp.x) * ss(uSpray.y - 2.5, uSpray.y - 0.3, rp.x),
                       ss(uSpray.z + 0.3, uSpray.z - 0.5, rp.x) * ss(uSpray.w - 2.5, uSpray.w - 0.3, rp.x));
    float band = ss(uTrMin.y + 0.5 + 0.45 * behind, uTrMin.y, h);
    float spray = band * (0.45 + 0.55 * band) * (0.6 + 0.4 * behind) * (0.8 + 0.45 * (nM.g - 0.5) + 0.2 * (speck - 0.5));
    float rear = ss(-0.5, -0.9, rn.x);
    float wake = rear * (ss(uTrMin.y + 0.9, uTrMin.y + 0.05, h) * (0.75 + 0.4 * (nM.g - 0.5)) * 0.8 + 0.05);
    // run-off: thin, faint lines hanging from the roof rail
    vec4 nS = texture(uNoise, vec3(rp.x * 0.9, rp.y * 0.035, rp.z * 0.9) + seed);
    float streak = ss(0.6, 0.67, nS.b) * ss(uTrMax.y - 1.6, uTrMax.y - 0.1, h) * (1.0 - ss(0.5, 0.9, abs(rn.y)));
    vec3 dd = min(abs(rp - uTrMin), abs(rp - uTrMax));
    float e = min(max(dd.x, dd.z), min(max(dd.y, dd.z), max(dd.y, dd.x)));
    float edge = ss(0.1, 0.02, e) * ss(0.5, 0.62, nF.r + 0.3 * (nA.a - 0.5));     // scuffed box corners
    // the roof from above (top-down and chase cameras): a faint grey film, settled more toward the back
    float roof = ss(0.7, 0.95, rn.y) * ss(uTrMax.y - 0.3, uTrMax.y, h) * (0.55 + 0.45 * ss(uTrMax.x - 4.0, uTrMin.x, rp.x)) * (0.7 + 0.6 * (nA.r - 0.5) + 0.4 * (nM.g - 0.5));
    c = mix(c, DUST * 1.5, clamp(roof, 0.0, 1.0) * 0.42);
    c = mix(c, c * vec3(0.78, 0.76, 0.73), streak * 0.45);
    c = mix(c, GRIME * 1.6, clamp(spray, 0.0, 1.0) * 0.58);
    c = mix(c, DUST * 1.3, wake * 0.45);
    c = mix(c, vec3(0.4, 0.4, 0.395), edge * 0.5);
    c *= mix(1.0, 0.85, 1.0 - aoRest);
    wRough = spray * 0.25 + wake * 0.2 + edge * 0.2 + (nM.r - 0.5) * 0.08;
    wCoat = 1.0 - clamp(spray + wake * 0.8 + edge, 0.0, 1.0);
  #elif SH_KIND == 3
    // worn chrome keeps a clear reflection: a slight haze overall, grime and a duller finish only at the lowest edge
    float low = ss(0.7, 0.3, h + mott * 0.1);
    c = mix(c, c * 0.75 + GRIME * 0.25, low * 0.4);
    wRough = 0.03 + (nM.r - 0.5) * 0.04 + low * 0.12 + (1.0 - aoRest) * 0.06;
  #elif SH_KIND == 4
    float bd = clamp(0.4 + (1.0 - aoRest) * 1.4, 0.0, 1.0) * (0.7 + 0.4 * speck);   // brake dust settles in the dish and round the nuts
    c = mix(c, vec3(0.075, 0.055, 0.04), bd * 0.75);
    c = mix(c, DUST, ss(0.55, 0.1, h) * 0.35);
    wRough = bd * 0.3;
  #elif SH_KIND == 5
    float side = ss(0.5, 0.9, abs(rn.z));
    float dusty = side * (0.35 + 0.45 * ss(0.3, 0.7, nM.g + (nF.g - 0.5) * 0.3)) * mix(0.8, 1.4, ss(0.7, 0.15, h)) + (1.0 - side) * 0.1;
    c = mix(c, DUST * 0.75, clamp(dusty * (0.8 + 0.3 * speck), 0.0, 1.0) * 0.55);
    wRough = 0.04;
  #elif SH_KIND == 6
    float up = ss(0.3, 0.9, rn.y);
    float low = ss(1.4, 0.2, h + mott * 0.4);
    float d = clamp(up * 0.5 + low * 0.45 + (1.0 - aoRest) * 0.25, 0.0, 1.0) * (0.65 + 0.35 * speck + 0.5 * mott);
    c = mix(c, DUST * 0.9, clamp(d, 0.0, 1.0) * 0.5);
    wRough = d * 0.25;
  #elif SH_KIND == 7
    wRough = ss(0.55, 0.75, nM.b) * 0.02; // glass: barely any smudge, or the softbox reflection breaks into blotches
  #elif SH_KIND == 8
    c = vec3(0.13, 0.13, 0.135); // the floor's outer edges read as the box's steel bottom rail, not raw wood
    wRough = -0.3;
  #endif
  // grime gathers in seams and shut lines (the fine joint volume, read at the parked place: it stays with the part)
  c = mix(c, GRIME * 0.55, seam * 0.5);
  wRough += seam * 0.2;
  wCoat *= 1.0 - seam;`;

// Patch a solid material: weathering for its kind (0: occlusion only) and occlusion from the volume at the point's
// current place. shared: the uniforms every patched material reads (uNoise, uAoA, uAoB, uAoMin, uAoSize, uShell, ...).
// fine: whether the fine joint volume applies (not to cargo, which leaves the place it was baked at).
// edge: strength of the faked bevel highlight on convex edges; the polished model has real rolled edges, where the
// 3 cm volume's highlight only wobbles.
export function weather(material, kind, shared, { fine = true, edge = 0.8 } = {}) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRest; varying vec4 vRest; varying vec3 vRestN, vShW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRest = aRest; vRestN = normal; vShW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n#define SH_KIND ${kind}\n#define SH_FINE ${fine ? 1 : 0}\n#define SH_EDGE ${edge.toFixed(2)}\n${AO_GLSL}
        uniform highp sampler3D uNoise, uFine; uniform float uShell, uAoAmt, uWear, uClosed, uAoRest; uniform vec3 uTrMin, uTrMax, uFineMin, uFineSize;
        uniform vec4 uSpray;
        float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); } // either edge order
        // mean visibility a few cm off the parked surface, 0.5 on open flat panel: lower in seams, higher on convex edges
        float fineAt(vec3 p) {
          vec3 u = (p - uFineMin) / uFineSize;
          return any(lessThan(u, vec3(0.0))) || any(greaterThan(u, vec3(1.0))) ? 0.5 : texture(uFine, u).r;
        }
        varying vec4 vRest; varying vec3 vRestN, vShW;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wRough = 0.0, wCoat = 1.0;
        vec3 shRn = normalize(vRestN) * (gl_FrontFacing ? 1.0 : -1.0);
        float shFine = SH_FINE == 1 ? fineAt(vRest.xyz + shRn * 0.04) : 0.5;
        // open: how much of the sky a point 12 cm off the face sees in the closed truck (0.5 open panel, ~0 sealed in)
        float shOpen = SH_FINE == 1 ? fineAt(vRest.xyz + shRn * 0.12) : 0.5;
        float shPart = abs(vRest.w), shTractor = step(0.99, shPart), shInterior = step(2.99, shPart);
        // inside the closed cab (its seats and bunk, the inner side of its panels): dark while the truck is shut, so no
        // gap or shut line ever shows the inside; it lights up as the doors and hood open, in see-through and lift
        float shSealed = uClosed * shTractor * max(shInterior, ss(0.1, 0.04, shOpen));
        #if SH_KIND > 0
        {
          vec3 rp = vRest.xyz, rn = shRn;
          float seam = ss(0.3, 0.12, shFine); // tight seams only, not a broad shadow
          float seed = fract(shPart), outside = ss(-0.02, 0.02, vRest.w) * (1.0 - shTractor * ss(0.16, 0.06, shOpen));
          vec4 nA = texture(uNoise, rp * 0.125 + seed);
          float aoRest = aoFrom(aoFetch(uAoA, rp + rn * 0.15), rn);
          vec3 c = diffuseColor.rgb;
          ${KINDS}
          float wear = uWear * outside; // faces inside the closed body stay clean
          diffuseColor.rgb = mix(diffuseColor.rgb, c, wear);
          wRough *= wear;
          wCoat = mix(1.0, wCoat, wear);
          #if SH_KIND == 1
          { // paint in an enclosed bay (the cab's front wall behind the hood) is a satin finish: it stays blue when the
            // hood tilts instead of mirroring the studio at a grazing angle
            float bay = ss(0.22, 0.1, shOpen);
            wCoat *= 1.0 - bay;
            wRough += bay * 0.35;
          }
          #endif
          #if SH_KIND == 1 || SH_KIND == 2
          // a body panel's hidden side, facing into the body or a wheel well: a dark liner. A back face that looks out into
          // open air is a panel modelled the wrong way round: it shades as paint.
          if (!gl_FrontFacing && shOpen < 0.45) { diffuseColor.rgb = vec3(0.02); wRough = 0.35; wCoat = 0.0; }
          #endif
        }
        #endif`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + wRough, 0.04, 1.0);')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= wCoat;\n#endif')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        {
          // uAoRest: a truck that moves as a whole (the drive) reads the volume at the parked place of each point
          vec3 shP = uAoRest > 0.5 ? vRest.xyz : vShW;
          vec3 wn = uAoRest > 0.5 ? shRn : inverseTransformDirection(normal, viewMatrix), q = shP + wn * 0.15;
          float shAo = vRest.w < 0.0
            // inside the body: the shell's own volume is too coarse there (blotches); an even dimming of the open-body value
            ? mix(1.0, aoFetch(uAoB, shP + wn * 0.4).x * mix(1.0, 0.42, uShell), uAoAmt)
            : mix(1.0, mix(aoFrom(aoFetch(uAoB, q), wn), aoFrom(aoFetch(uAoA, q), wn), uShell), uAoAmt);
          // joints: the fine volume darkens shut lines and seams while the truck is closed; convex edges catch a soft
          // highlight as if the panel were rounded there (no bevel in the model)
          shAo *= mix(1.0, ss(0.03, 0.3, shFine), uClosed); // flat panel (0.5) and small sampling noise stay untouched
          float shEdge = ss(0.54, 0.68, shFine) * (gl_FrontFacing && SH_KIND != 7 ? 1.0 : 0.0); // not on glass
          reflectedLight.indirectDiffuse *= shAo;
          reflectedLight.directDiffuse *= mix(1.0, shAo, 0.35); // the fill light casts no shadow: let the occlusion stand in
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= shAo;
          #endif
          float shDark = mix(1.0, 0.04, shSealed);
          reflectedLight.directDiffuse *= shDark;
          reflectedLight.indirectDiffuse *= shDark;
          reflectedLight.directSpecular *= shDark;
          totalEmissiveRadiance *= shDark;
          float shLift = (1.0 + shEdge * SH_EDGE * (1.0 - 0.75 * metalnessFactor)) * shDark; // bare metal is all reflection: a light touch
          reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), shAo, material.roughness) * shLift;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= shLift;
            clearcoatSpecularDirect *= shDark;
          #endif
        }`);
  };
  material.customProgramCacheKey = () => `weather-${kind}-${fine ? 1 : 0}-${edge}`;
  material.needsUpdate = true;
  return material;
}
