// The Pacific: one flat disc to the horizon that follows the camera, all its detail in the shading. Wave slopes come
// from a tiling height field baked once on the GPU (a sum of sines with whole wave numbers, so it tiles) read at two
// scales drifting apart, plus three long swells done analytically. Light on the water: Fresnel, the sky cube for the
// reflection, a Beckmann sun glint whose width grows with the slope variance the far, filtered texels lose (the
// glitter path toward a low sun; after Bruneton et al. 2010 as used in Leon Lin's open-water), and the haze.
// Near the coast a shore field, rendered from above once per kilometre and blurred, gives depth (turquoise shallows)
// and the distance to the rocks for the surf: white water at the foot of the cliffs and lines of foam rolling in.
import * as THREE from 'three';
import { hazeGlsl } from './sky.js';

const WAVE_N = 512;
export const SHORE = { size: 4096, res: 1024, hmax: 40 };
const SWELL = { a0: -1.75, da: 0.23, l0: 95, dl: 37 }; // long swells rolling in from the sea (+z) toward the land

function bakeWaves(renderer) {
  const rt = new THREE.WebGLRenderTarget(WAVE_N, WAVE_N, { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  rt.texture.anisotropy = 8;
  const waves = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 160; i++) {
    // wave numbers spread about the wind (from the sea, +z, toward the land), longer waves stronger
    const k = 3 + rnd() * rnd() * 44, a = (rnd() + rnd() - 1) * 1.5 + 1.9;
    const kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k);
    if (!kx && !ky) continue;
    waves.push([kx, ky, 0.4 / Math.pow(Math.hypot(kx, ky), 1.3) * (0.5 + rnd()), rnd() * 6.2832]);
  }
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv;
      void main() {
        vec2 g = vec2(0.); float h = 0.;
        ${waves.map(([x, y, a, p]) => `{ float ph = 6.2831853 * dot(vUv, vec2(${x}., ${y}.)) + ${p.toFixed(4)};
          h += ${a.toFixed(5)} * sin(ph); g += ${(a * 6.2831853).toFixed(5)} * cos(ph) * vec2(${x}., ${y}.); }`).join('\n')}
        gl_FragColor = vec4(g * 0.06, h, 1.);   // slope per tile length, scaled; height
      }`,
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

// Shore field: heights seen from straight above (layer 3: the ground pieces and the rocks), then blurred land masks.
function createShoreField(renderer) {
  const { size, res, hmax } = SHORE;
  const opts = { type: THREE.UnsignedByteType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
  const raw = new THREE.WebGLRenderTarget(res, res, opts), a = new THREE.WebGLRenderTarget(res, res, { ...opts, depthBuffer: false });
  const out = new THREE.WebGLRenderTarget(res, res, { ...opts, depthBuffer: false });
  const cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 1, 6000);
  cam.up.set(0, 0, -1);
  cam.layers.set(3);
  const heightMat = new THREE.ShaderMaterial({
    vertexShader: `#include <common>
      varying float vY;
      void main() {
        vec4 wp = vec4(position, 1.);
        #ifdef USE_INSTANCING
        wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vY = wp.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `varying float vY;
      void main() { float land = step(-0.4, vY); gl_FragColor = vec4(clamp(0.5 + vY / ${(2 * hmax).toFixed(1)}, 0., 1.), land, land, 1.); }`,
    side: THREE.DoubleSide,
  });
  const blur = new THREE.ShaderMaterial({
    uniforms: { uSrc: { value: null }, uDir: { value: new THREE.Vector2() }, uKeep: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    // G: wide blur (sigma 7 texels, ~28 m); B: narrow (sigma 1.6 texels, ~6 m); R kept
    fragmentShader: `uniform sampler2D uSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(uSrc, vUv);
        float g = 0., b = 0., wg = 0., wb = 0.;
        for (int i = -16; i <= 16; i++) {
          float x = float(i);
          vec4 s = texture2D(uSrc, vUv + uDir * x);
          float kg = exp(-x * x / 98.), kb = exp(-x * x / 5.1);
          g += s.g * kg; wg += kg; b += s.b * kb; wb += kb;
        }
        gl_FragColor = vec4(c.r, g / wg, b / wb, 1.);
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur);
  quad.frustumCulled = false;
  const flat = new THREE.Scene().add(quad), fcam = new THREE.Camera();
  const centre = new THREE.Vector3();
  function update(scene, at) {
    centre.set(at.x, 0, at.z);
    cam.position.set(at.x, 3000, at.z);
    cam.lookAt(at.x, 0, at.z);
    cam.updateMatrixWorld();
    const was = { rt: renderer.getRenderTarget(), bg: scene.background, ov: scene.overrideMaterial, fog: scene.fog, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(),
      shadow: renderer.shadowMap.autoUpdate };
    scene.background = null;
    scene.overrideMaterial = heightMat;
    scene.fog = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(raw);
    renderer.clear();
    renderer.render(scene, cam);
    Object.assign(scene, { background: was.bg, overrideMaterial: was.ov, fog: was.fog });
    blur.uniforms.uSrc.value = raw.texture;
    blur.uniforms.uDir.value.set(1 / res, 0);
    renderer.setRenderTarget(a);
    renderer.render(flat, fcam);
    blur.uniforms.uSrc.value = a.texture;
    blur.uniforms.uDir.value.set(0, 1 / res);
    renderer.setRenderTarget(out);
    renderer.render(flat, fcam);
    renderer.setRenderTarget(was.rt);
    renderer.setClearColor(was.clear, was.alpha);
    renderer.shadowMap.autoUpdate = was.shadow;
  }
  return { texture: out.texture, centre, update, shift(dx, dz) { centre.x -= dx; centre.z -= dz; } };
}

export function createOcean(renderer, { sky, sd, sunE }) {
  const waves = bakeWaves(renderer);
  const shore = createShoreField(renderer);
  const uniforms = {
    uWave: { value: waves }, uSky: { value: sky }, uShore: { value: shore.texture }, uShoreC: { value: shore.centre },
    uTime: { value: 0 }, uSwell: { value: new THREE.Vector3() }, uSunE: { value: sunE.clone() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform sampler2D uWave, uShore; uniform samplerCube uSky; uniform vec3 uShoreC, uSunE, uSwell; uniform float uTime;
      varying vec3 vW;
      ${hazeGlsl(sd)}
      const float SWELL_A0 = ${SWELL.a0.toFixed(3)}, SWELL_DA = ${SWELL.da.toFixed(3)}, SWELL_L0 = ${SWELL.l0.toFixed(1)}, SWELL_DL = ${SWELL.dl.toFixed(1)};
      float wH(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main() {
        vec3 V = cameraPosition - vW; float dist = length(V); vec3 v = V / dist;
        vec2 p = vW.xz;   // the origin moves in 1280 m steps; every tile here divides 1280 (and 4/5, 3/5 of it)
        // two scales of the baked field drifting apart (the finer one turned by a 3-4-5 angle so the tiles never line
        // up), gusts that roughen patches of sea, and three long swells rolling in from the sea (+z)
        vec2 pr = mat2(.8, .6, -.6, .8) * p;
        vec4 t1 = texture(uWave, p / 64. + uTime * vec2(.0042, -.0021));
        vec4 t2 = texture(uWave, pr / 16. + uTime * vec2(-.0105, .0082));
        vec4 t3 = texture(uWave, p / 4. + uTime * vec2(.021, .017));
        float gust = smoothstep(-.35, .45, texture(uWave, p / 640. + uTime * vec2(.0007, .0004)).b + texture(uWave, pr / 256.).b * .6);
        float far = smoothstep(60., 900., dist), far2 = smoothstep(25., 300., dist);
        vec2 s = t1.xy / 64. * 2.2 + t2.xy / 16. * (.7 + .9 * gust) * (1. - far * .7) + t3.xy / 4. * .35 * (.5 + gust) * (1. - far2);
        s *= 6.;
        vec2 sw = vec2(0.);
        for (int i = 0; i < 3; i++) {
          float fi = float(i), ang = SWELL_A0 + fi * SWELL_DA, k = 6.2831853 / (SWELL_L0 + SWELL_DL * fi);
          vec2 dir = vec2(cos(ang), sin(ang));
          float ph = k * dot(p, dir) - sqrt(9.81 * k) * uTime + uSwell[i];  // uSwell: each swell's phase at the origin
          sw += dir * k * (.55 - fi * .13) * cos(ph);
        }
        s += sw * (1. - far * .5);
        // slope variance lost to filtering and to waves too small to draw, so the glint widens with distance
        float s2 = .005 + .012 * gust + .03 * far + .02 * far2;
        vec3 n = normalize(vec3(-s.x, 1., -s.y));
        // the shore field: sea-floor height and how close the land is (wide and narrow)
        vec2 su = vec2(vW.x - uShoreC.x, uShoreC.z - vW.z) / ${SHORE.size.toFixed(1)} + .5;   // the field's camera looks down with -z up
        vec4 sh = any(lessThan(su, vec2(.002))) || any(greaterThan(su, vec2(.998))) ? vec4(0.) : texture(uShore, su);
        float floorY = (sh.r - .5) * ${(2 * SHORE.hmax).toFixed(1)}, depth = max(0., -floorY);
        float nearW = sh.g, nearN = sh.b;
        n = normalize(mix(n, vec3(0., 1., 0.), nearN * .5));
        float cosV = max(dot(n, v), 1e-3);
        float F = .02 + .98 * pow(1. - cosV, 5.);
        vec3 r = reflect(-v, n); r.y = abs(r.y) + .002;
        vec3 sky = textureLod(uSky, r, 1.5 + 3. * far).rgb;
        vec3 l = ${'AP_SD'}, h = normalize(v + l);
        float nh = max(dot(n, h), 1e-3), nh2 = nh * nh;
        float D = exp(-(1. - nh2) / (nh2 * s2)) / (3.14159 * s2 * nh2 * nh2);
        float Fh = .02 + .98 * pow(1. - max(dot(v, h), 0.), 5.);
        vec3 glint = uSunE * Fh * D / (4. * cosV) * step(0., l.y);
        vec3 amb = textureLod(uSky, vec3(0., 1., 0.), 6.).rgb;
        vec3 deep = vec3(.0016, .009, .03), shallow = vec3(.012, .075, .09);
        float sh0 = (1. - smoothstep(1., 16., depth)) * smoothstep(.0, .25, nearW);
        vec3 body = mix(deep, shallow, sh0) * (amb * 1.6 + uSunE * .22);
        body += vec3(.01, .05, .045) * uSunE * max(0., dot(n, -normalize(vec3(l.x, -.4, l.z)))) * .35; // light through crests
        vec3 c = body * (1. - F) + sky * F + glint;
        // surf: white water at the rocks, lines of foam rolling in, a lace of old foam between them
        float lace = texture(uWave, p / 8. + uTime * vec2(.003, -.004)).b;
        float wash = smoothstep(.25, .62, nearN) * (.55 + .45 * smoothstep(-.4, .5, lace + sin(uTime * 1.3 + p.x * .05) * .3));
        float ph = nearW * 7. + uTime * .16 + lace * .25;
        float band = smoothstep(.82, .97, fract(ph)) * smoothstep(.05, .3, nearW) * (1. - smoothstep(.8, .97, nearW));
        float foam = clamp(max(wash, band * smoothstep(-.1, .4, lace) * .8) + smoothstep(.35, .7, lace) * smoothstep(.1, .5, nearW) * .25, 0., 1.);
        foam *= 1. - smoothstep(1500., 5000., dist) * .7;
        vec3 foamC = vec3(.85, .86, .84) * (uSunE * max(n.y * l.y + .25, 0.) * .5 + amb * 1.4);
        c = mix(c, foamC, foam);
        gl_FragColor = vec4(apHaze(c, -v, dist), 1.);
      }`,
  });
  // rings out to 40 km, denser near the middle
  const radii = [0];
  for (let r = 25; r < 40000; r *= 1.22) radii.push(r);
  radii.push(40000);
  const seg = 96, verts = [], index = [];
  for (const r of radii) for (let k = 0; k < seg; k++) verts.push(Math.cos((k / seg) * Math.PI * 2) * r, 0, Math.sin((k / seg) * Math.PI * 2) * r);
  for (let i = 0; i < radii.length - 1; i++) {
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k, b = i * seg + ((k + 1) % seg), c = a + seg, d = b + seg;
      index.push(a, b, c, b, d, c); // counter-clockwise seen from above
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(index);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  return {
    mesh, shore, uniforms,
    tick(t, cam, origin) {
      uniforms.uTime.value = t;
      mesh.position.set(cam.position.x, 0, cam.position.z);
      for (let i = 0; i < 3; i++) {
        const ang = SWELL.a0 + i * SWELL.da, k = (2 * Math.PI) / (SWELL.l0 + SWELL.dl * i);
        uniforms.uSwell.value.setComponent(i, (k * (origin.x * Math.cos(ang) + origin.z * Math.sin(ang)) + i * 1.9) % (2 * Math.PI));
      }
    },
  };
}
