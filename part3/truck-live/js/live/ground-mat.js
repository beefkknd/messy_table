// One material for every piece of the coast: asphalt with its markings, gravel shoulders, dirt, dry golden grass,
// coastal scrub, ice plant on the bluffs, rock on the steep faces, wet rock and surf at the waterline, and the guardrail
// (galvanised beam, timber posts). Regions come from the road coordinates (s, d) and the slope; texture from a noise
// tile baked once on the GPU and read at a few scales (bake noise once, read it cheaply: Leon Lin's rule, research/kb).
// The vertex shader slides near pieces into their far-piece shape with distance along the road (see chunks.js).
import * as THREE from 'three';
import { S_WRAP } from './chunks.js';

// 512^2 tiling value-noise fbm, four scales in RGBA (hash after Inigo Quilez)
export function bakeNoise2D(renderer, N = 512) {
  const rt = new THREE.WebGLRenderTarget(N, N, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  rt.texture.anisotropy = 8;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 x, float per) { vec2 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
        return mix(mix(hash(mod(i, per)), hash(mod(i + vec2(1., 0.), per)), f.x), mix(hash(mod(i + vec2(0., 1.), per)), hash(mod(i + vec2(1., 1.), per)), f.x), f.y); }
      float fbm(vec2 p, float per) { float s = 0., a = .5, w = 0.; for (int o = 0; o < 4; o++) { s += a * vn(p * per, per); w += a; a *= .5; per *= 2.; } return s / w; }
      void main() { gl_FragColor = vec4(fbm(vUv, 4.), fbm(vUv + .31, 8.), fbm(vUv + .57, 16.), fbm(vUv + .79, 32.)); }`,
    depthTest: false, depthWrite: false,
  }));
  quad.frustumCulled = false;
  const was = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(new THREE.Scene().add(quad), new THREE.Camera());
  renderer.setRenderTarget(was);
  quad.geometry.dispose();
  quad.material.dispose();
  return rt.texture;
}

export function groundMaterial(noise) {
  const uniforms = { uNoise: { value: noise }, uTruckS: { value: 0 }, uTime: { value: 0 }, uSnow: { value: 1 } };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aMorph, aMorphN; attribute vec4 aInfo; attribute vec2 aSD; uniform float uTruckS;
        varying vec2 vSD; varying vec4 vInfo; varying vec3 vGW, vGN; varying float vEdge;`)
      .replace('#include <beginnormal_vertex>', `
        float dS = mod(aSD.x - uTruckS + ${S_WRAP / 2}., ${S_WRAP}.) - ${S_WRAP / 2}.;
        float mk = 1. - max(smoothstep(1300., 1500., dS), smoothstep(800., 990., -dS));
        // the world's far ends (6.1 km ahead, 4.6 km behind) go all the way into the haze, so a piece built there never shows
        vEdge = max(smoothstep(4500., 5800., dS), smoothstep(3300., 4350., -dS));
        vec3 objectNormal = normalize(mix(aMorphN, normal, mk));
        vGN = objectNormal;
        #ifdef USE_TANGENT
        vec3 objectTangent = vec3(tangent.xyz);
        #endif`)
      .replace('#include <begin_vertex>', `vec3 transformed = mix(aMorph, position, mk);
        vSD = aSD; vInfo = aInfo; vGW = (modelMatrix * vec4(transformed, 1.)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNoise; uniform float uTime, uSnow;
        varying vec2 vSD; varying vec4 vInfo; varying vec3 vGW, vGN; varying float vEdge;
        float gs(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
        float band(float x, float c, float w) { float aa = fwidth(x) * .75; return gs(w + aa, w - aa, abs(x - c)); }
        // the rock's relief (m) on the cut (sea 0) or the sea cliff and scarp (sea 1), by road distance and height: bed
        // edges, blocks, streaks. Its slope comes from samples beside the point, not screen derivatives, which would
        // show every triangle edge.
        float reliefH(float s, float y, float sea) {
          vec4 b = texture(uNoise, vec2(s, y * 1.6) / 4.);
          if (sea > .5) return .3 * (sin(y * 1.9 + 2. * b.b) * .5 + .5) + .12 * b.r;
          float lf = fract(y * .8 + 12. * (texture(uNoise, vec2(s / 1024., .37)).r - .5) + .35 * (b.g - .5));
          float streak = texture(uNoise, vec2(s / 16. + .15 * b.r, y / 64.)).g;
          float blocks = texture(uNoise, mat2(.8, .6, -.6, .8) * vec2(s, y * 1.3) / 2.).r * .5 + b.g * .7 + texture(uNoise, vec2(s, y * 1.6) / 16.).b * .9;
          return .14 * gs(0., .12, lf) * gs(1., .86, lf) + .16 * blocks - .06 * gs(.5, .7, streak);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float gRough = .9, gMetal = 0.;
        vec3 gBump = vec3(0.);
        {
          vec2 q = vGW.xz;
          float s = vSD.x, d = vSD.y, kind = vInfo.x, pave = vInfo.y, turn = vInfo.z;
          // world tiles all divide 1280 m, the step the origin moves in, so nothing jumps when it moves
          vec4 nM = texture(uNoise, q / 256.), nS = texture(uNoise, q / 32.), nF = texture(uNoise, q / 4.), nX = texture(uNoise, q / .625);
          float slope = normalize(vGN).y, y = vGW.y;
          vec3 c;
          if (kind > 1.5) {                                                // timber guardrail post, weathered grey
            c = vec3(.15, .13, .11) * (.8 + .4 * nX.g); gRough = .85;
          } else if (kind > .5) {                                           // galvanised W-beam, dulled and streaked
            float dull = gs(.4, .7, nS.r + .3 * (nX.b - .5));
            c = vec3(.5, .51, .5) * (.85 + .3 * nF.g) * mix(1., .7, dull); gMetal = .65; gRough = .46 + .2 * dull;
            c = mix(c, vec3(.3, .2, .12), gs(.66, .8, nS.a) * .5);          // a little rust
            float hk = vInfo.w;                                              // 0 top .. 1 bottom of the beam
            c *= 1. - .45 * gs(.2, 0., abs(hk - .5)) - .25 * gs(.08, 0., hk) - .3 * gs(.92, 1., hk);  // the W's grooves and rolled edges
          } else if (d > -${(3.6 + 1.0).toFixed(1)} && d < pave) {          // asphalt
            float aged = .12 + .04 * (nM.g - .5) + .025 * (nS.b - .5);
            float wheel = 0.;                                                // polished, darker wheel paths
            for (int k = 0; k < 4; k++) { float lane = k < 2 ? 1.8 : -1.8, off = (k == 0 || k == 2) ? .95 : -.95;
              wheel = max(wheel, gs(.55, .15, abs(d - lane - off))); }
            c = vec3(aged * (.95 - .12 * wheel)) * vec3(1., .98, .95);
            gRough = .82 - .18 * wheel + .1 * (nX.a - .5);
            float pch = gs(.6, .64, texture(uNoise, vec2(s / 64., d / 9.) ).r) * (1. - gs(3., 3.6, abs(d)));
            c *= 1. - .3 * pch;
            float crack = band(fract(s / 11. + .2 * nS.g) * 11., 5.5, .03) * gs(.4, .6, nM.r) + band(d + .4 * (nS.a - .5), .9, .02) * gs(.5, .7, nS.r);
            c *= 1. - .5 * crack;
            float wear = gs(.25, .75, nF.r + .4 * (nX.g - .5));
            float yel = (band(d, .11, .05) + band(d, -.11, .05)) * (.75 + .25 * wear);
            float whi = (band(d, ${(3.6 - 0.075).toFixed(3)}, .075) + band(d, ${(-3.6 + 0.075).toFixed(3)}, .075)) * (.7 + .3 * wear);
            c = mix(c, vec3(.78, .56, .1), yel * .92);
            c = mix(c, vec3(.72), whi * .9);
            gRough = mix(gRough, .55, max(yel, whi));
            c = mix(c, vec3(.13, .12, .1), gs(3.6 + 1.2, 3.6 + 2.4, d) * turn);  // the turnout's packed dirt
          } else if (d + .3 * (nF.g - .5) > -5.6 && d + .25 * (nF.a - .5) < pave + .9) {   // gravel shoulders, a ragged edge
            c = vec3(.27, .25, .21) * (.75 + .5 * nX.r) * (.9 + .2 * nF.g); gRough = .95;
            c = mix(c, vec3(.16, .13, .09), gs(.5, .8, nS.b) * .5);
          } else {
            // natural ground: dry golden grass, chaparral thick in the gullies and on north faces, ice plant on the sea
            // bluff, bare rock in the road cut, its scarp and the sea cliff (codes below 0), rock wherever it is steep
            float code = vInfo.w, veg = clamp(code, 0., 1.);
            float bare = gs(-.3, -.7, code + .7 * (nS.r - .5));
            float rock = max(bare, gs(.62, .45, slope + .14 * (nS.g - .5) + .08 * (nF.r - .5)));
            // tawny dry grass, lighter on the open faces, a little greener down the gullies
            vec3 grass = mix(vec3(.47, .35, .19), vec3(.37, .28, .16), nM.b) * (.84 + .28 * nF.r) * (.9 + .2 * nX.a);
            float north = clamp(-normalize(vGN).x * 1.6, 0., 1.);
            grass = mix(grass, vec3(.3, .27, .15), .45 * gs(.55, .95, veg) * (.5 + .5 * nM.g));
            // chaparral: a broad cover (where it grows thick) broken into single bushes against a fine noise, so its edge
            // thins out bush by bush; far away, where the fine noise has filtered to its mean, the band widens to a blend
            float cov = gs(.42, .82, veg * .45 + nM.a * .12 + nS.r * .3 + nF.b * .12 + .14 * north);
            float far = smoothstep(15., 250., length(vGW - cameraPosition));
            // two scales, one turned by a 3-4-5 angle (tiles that divide 1280 m), so the bushes never line up in rows
            float bush = texture(uNoise, mat2(.8, .6, -.6, .8) * q / 8.).b * .55 + texture(uNoise, q / 2.5).g * .45, bw = .07 + .4 * far;
            float scrub = gs(-bw, bw, cov - bush) * (.15 + .85 * cov);
            vec3 shrub = mix(vec3(.055, .062, .04), vec3(.15, .145, .095), gs(.3, .8, nF.a * .7 + nX.b * .5));
            grass = mix(grass, shrub, scrub);
            // ice plant in a band along the bluff, in loose mats (green going red)
            float ice = d > pave + .9 ? gs(.56, .7, nS.a + .25 * (nF.r - .5)) * gs(.3, .55, nX.r * .6 + nF.g * .4) * gs(15., 4., d - pave) * (1. - rock) * .6 : 0.;
            vec3 iceC = mix(vec3(.17, .2, .07), vec3(.36, .12, .13), gs(.45, .75, nF.a));
            grass = mix(grass, iceC, ice);
            // on a cliff, x/z noise smears into vertical streaks: rock reads its noise across the face (s, height)
            // (s tiles divide the 16384 m the road coordinate wraps at)
            vec4 rA = texture(uNoise, vec2(s, y * 1.6) / 32.), rB = texture(uNoise, vec2(s, y * 1.6) / 4.);
            float strata = sin(y * 1.9 + 5. * rA.g + 2. * rB.b) * .5 + .5;
            vec3 seaRock = mix(vec3(.15, .14, .13), vec3(.09, .085, .08), strata * .6 + .4 * rA.r) * (.7 + .6 * rB.g);
            seaRock = mix(seaRock, vec3(.3, .22, .13), gs(.66, .8, rA.a) * .35);   // a little orange lichen
            // the road cut: beds of sandstone and shale of their own thickness and tone, dipping gently along the road;
            // dark streaks washed down from each ledge; grass and scrub taking the benches and the upper face
            float f = clamp(-1. - code, 0., 1.);
            float bz = y * .8 + 3. * (texture(uNoise, vec2(s / 1024., .37)).r - .5) * 4. + .35 * (rB.g - .5);
            float li = floor(bz), lf = fract(bz);
            float h1 = fract(sin(li * 12.9898) * 43758.5453), h2 = fract(sin(li * 78.233 + 1.7) * 23421.631);
            vec3 cutC = mix(vec3(.36, .29, .2), vec3(.19, .17, .15), h1);
            cutC = mix(cutC, vec3(.42, .37, .29), step(.7, h2) * .8);
            cutC = mix(cutC, vec3(.15, .14, .13), step(h2, .15) * .7);          // a dark shale bed now and then
            cutC *= (.9 + .1 * gs(0., .06, lf) * gs(1., .92, lf)) * (.8 + .35 * rB.b) * (.92 + .16 * texture(uNoise, vec2(s, y * 3.) / 2.).a);
            float streak = texture(uNoise, vec2(s / 16. + .15 * rA.r, y / 64.)).g * .65 + texture(uNoise, vec2(s / 32. + .1 * rB.g, y / 128.)).b * .35;
            cutC *= 1. - .3 * gs(.52, .68, streak);   // stains washed down the face, wandering, a few metres apart
            float bench = gs(.55, .85, slope);
            float creep = gs(.45, .75, f * .8 + bench * .55 + .35 * (nS.b - .5) + .2 * (nF.r - .5));
            cutC = mix(cutC, mix(grass, shrub, gs(.5, .7, nF.b + .3 * bench) * .7), creep);
            // the talus at the foot of the cut: loose gravel and stones, grey-tan, spilling toward the ditch
            float talus = d < 0. ? gs(-8.9, -8.1, d + .5 * (nF.b - .5)) * (1. - gs(-6.2, -5.4, d)) : 0.;
            vec2 pq = q / .15625;
            float peb = texture(uNoise, pq).r * .6 + texture(uNoise, pq * .5 + .3).g * .4;
            vec3 talusC = mix(vec3(.29, .26, .21), vec3(.2, .19, .17), gs(.4, .6, peb)) * (.75 + .5 * nX.r);
            talusC *= 1. - .35 * gs(.62, .7, peb);                              // shadowed gaps between stones
            vec3 rockC = d < 0. ? cutC : seaRock;
            c = mix(grass, rockC, rock);
            c = mix(c, talusC, talus);
            c = mix(c, vec3(.17, .12, .08), gs(-7.3, -6.2, d) * gs(-5.4, -6.2, d) * .7);  // the damp ditch
            gRough = mix(.95, .8, rock);
            gBump = vec3(nX.r - .5, 0., nX.g - .5) * .25 * (1. - rock);   // x/z noise would smear into vertical lines on a face
            // rock relief: the beds' edges, blocks and cracks across the face, pebbles in the talus; gone with distance
            float near = (1. - smoothstep(40., 160., length(vGW - cameraPosition))) * rock;
            if (near > .002) {
              float sea = float(d > 0.), e = .05, h0 = reliefH(s, y, sea);
              vec2 g = vec2(reliefH(s + e, y, sea) - h0, reliefH(s, y + e, sea) - h0) / e;
              vec3 N = normalize(vGN), T = normalize(cross(vec3(0., 1., 0.), N) + 1e-5), B = normalize(vec3(0., 1., 0.) - N * N.y + 1e-5);
              gBump -= near * 2.6 * (g.x * T + g.y * B);
            }
            // snow on the highest tips: it lies on the gentler faces and ledges and leaves the steep rock bare, its line
            // broken by drifts; just below it the grass gives way to rock
            float sl = 480. + 50. * (nM.r - .5) + 22. * (nS.g - .5);
            float hold = gs(.4, .68, slope + .18 * (nS.a - .5) + .1 * (nF.r - .5));
            float gully = gs(.58, .7, texture(uNoise, q / 64.).g * .6 + nS.b * .4);
            float snow = uSnow * gs(sl - 10., sl + 14., y + 14. * (nF.b - .5)) * hold * (1. - .8 * gully * gs(sl + 40., sl, y));
            float alp = uSnow * gs(sl - 70., sl - 10., y);
            c = mix(c, vec3(.2, .19, .18) * (.75 + .5 * nS.r), alp * (1. - snow) * .75);
            c = mix(c, mix(vec3(.72, .76, .84), vec3(.9, .9, .9), gs(.55, .9, slope)), snow);
            gRough = mix(gRough, .5, snow);
            // the waterline: wet dark rock with a sheen, then the wash
            float wet = gs(3.2, .4, y + .6 * nF.g);
            c *= 1. - .55 * wet; gRough = mix(gRough, .22, wet);
            float lace = texture(uNoise, q / 2.5 + uTime * vec2(.02, -.015)).a;
            float wash = gs(1.6, -.2, y - .9 * sin(uTime * .9 + q.x * .03 + q.y * .02)) * gs(-1.2, .2, y) * gs(.35, .6, lace + .25);
            c = mix(c, vec3(.82), wash);
          }
          diffuseColor.rgb = c;
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gMetal;')
      .replace('#include <fog_fragment>', `#ifdef USE_FOG
        gl_FragColor.rgb = apHaze(gl_FragColor.rgb, normalize((vec4(vApV, 0.) * viewMatrix).xyz), length(vApV) + 1e5 * vEdge * vEdge);
        #endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(gBump * .35, 0.)).xyz);`);
  };
  m.customProgramCacheKey = () => 'live-ground-3';
  return { material: m, uniforms };
}
