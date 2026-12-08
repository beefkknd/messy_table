// Fast wheels as a camera sees them. A ten-hole wheel at road speed turns about 47 degrees a frame at 60 Hz, so drawn
// sharp it seems to creep forward (and in a 30 fps clip, backward). Above walking pace each wheel's outer face is covered
// by a disc showing the face smeared all the way round: its colour, metal and holes averaged at each radius (measured
// once from the wheel itself), so it reads as a blurred rim. On it a few soft streaks turn the right way at a rate no
// frame rate can alias (at most two turns a second), the cue a real smeared rim gives of which way it spins.
import * as THREE from 'three';

const R = 0.47, BINS = 64, RES = 256, TYRE = 0.51;
const SPIN_CAP = 2 * Math.PI * 2; // rad/s the streaks may turn at

// the wheel's outer face, seen square on from outside (+z), averaged round each radius: rgb albedo (linear), a metalness
function radialProfile(renderer, spin) {
  const scene = new THREE.Scene(), made = [];
  spin.traverse((o) => {
    if (!o.isMesh) return;
    const m = new THREE.MeshBasicMaterial({ color: o.material.color });
    m.userData.metal = o.material.metalness ?? 0;
    const c = new THREE.Mesh(o.geometry, m);
    c.matrixAutoUpdate = false;
    c.matrix.copy(o.matrix); // relative to the spin group, which sits at the hub
    scene.add(c);
    made.push([c, m]);
  });
  const cam = new THREE.OrthographicCamera(-R, R, R, -R, 0.01, 10);
  cam.position.set(0, 0, 5);
  cam.lookAt(0, 0, 0);
  const rt = new THREE.WebGLRenderTarget(RES, RES);
  const was = { rt: renderer.getRenderTarget(), c: renderer.getClearColor(new THREE.Color()), a: renderer.getClearAlpha(), tm: renderer.toneMapping };
  renderer.toneMapping = THREE.NoToneMapping;
  const read = () => {
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, cam);
    const px = new Uint8Array(RES * RES * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, RES, RES, px);
    return px;
  };
  const albedo = read();
  for (const [, m] of made) m.color = new THREE.Color(m.userData.metal, m.userData.metal, m.userData.metal);
  const metal = read();
  renderer.setRenderTarget(was.rt);
  renderer.setClearColor(was.c, was.a);
  renderer.toneMapping = was.tm;
  rt.dispose();
  for (const [, m] of made) m.dispose();
  const acc = new Float64Array(BINS * 5);
  const lin = (v) => v / 255; // the target holds linear values
  for (let y = 0; y < RES; y++) for (let x = 0; x < RES; x++) {
    const r = Math.hypot((x + 0.5) / RES * 2 - 1, (y + 0.5) / RES * 2 - 1);
    if (r >= 1) continue;
    const b = Math.min(BINS - 1, Math.floor(r * BINS)), i = (y * RES + x) * 4, hit = albedo[i + 3] > 127;
    // through a hole: the dark drum behind
    acc[b * 5] += hit ? lin(albedo[i]) : 0.02; acc[b * 5 + 1] += hit ? lin(albedo[i + 1]) : 0.02; acc[b * 5 + 2] += hit ? lin(albedo[i + 2]) : 0.02;
    acc[b * 5 + 3] += hit ? lin(metal[i]) : 0; acc[b * 5 + 4]++;
  }
  const data = new Float32Array(BINS * 4);
  for (let b = 0; b < BINS; b++) for (let k = 0; k < 4; k++) data[b * 4 + k] = acc[b * 5 + k] / Math.max(1, acc[b * 5 + 4]);
  const tex = new THREE.DataTexture(data, BINS, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// a flat disc in the wheel's own frame (x, y in the wheel's plane) at z, facing +z (sign 1) or -z
function disc(z, sign) {
  const n = 48, pos = [0, 0, z], nor = [0, 0, sign], idx = [];
  for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; pos.push(Math.cos(a) * R, Math.sin(a) * R, z); nor.push(0, 0, sign); }
  for (let k = 0; k < n; k++) { const a = 1 + k, b = 1 + ((k + 1) % n); sign > 0 ? idx.push(0, a, b) : idx.push(0, b, a); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function material(profile, uniforms) {
  const m = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.5, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { uProf: { value: profile } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWheel;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWheel = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uProf; uniform float uOn, uAng; varying vec3 vWheel;
        float wbR; vec4 wbP;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        wbR = length(vWheel.xy) / ${R.toFixed(3)};
        wbP = texture2D(uProf, vec2(wbR, .5));
        {
          // three soft streaks on the rim, a bright head and a fading tail behind it (the face turns toward smaller angles)
          float a = atan(vWheel.y, vWheel.x), u = fract((a - uAng) / 2.0943951);
          float streak = smoothstep(1., .9, u) * exp(-u * 4.) * smoothstep(.25, .4, wbR) * smoothstep(.66, .5, wbR);
          // the smeared face sits in the rim's dish: a little darker than the paint seen square on
          diffuseColor.rgb = wbP.rgb * mix(.8, 1., smoothstep(.55, .75, wbR)) * (1. + .28 * streak);
        }
        diffuseColor.a = uOn * smoothstep(1., .9, wbR);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(.88, .38, wbP.a);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = wbP.a * .8;');
  };
  m.customProgramCacheKey = () => 'live-wheel-blur';
  return m;
}

export function createWheelBlur(renderer, rig) {
  const kinds = new Map(); // profile per kind of wheel (front, drive, trailer), from its right-hand wheel
  const kindOf = (w) => (w.front ? 'front' : w.trailer ? 'trailer' : 'drive');
  for (const w of rig.wheels) if (/_r$/.test(w.part) && !kinds.has(kindOf(w))) kinds.set(kindOf(w), radialProfile(renderer, w.spin));
  const carriers = { tractor: { uOn: { value: 0 }, uAng: { value: 0 } }, trailer: { uOn: { value: 0 }, uAng: { value: 0 } } };
  const discs = [];
  for (const w of rig.wheels) {
    const box = new THREE.Box3();
    w.spin.traverse((o) => o.isMesh && (o.geometry.computeBoundingBox(), box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrix))));
    const right = /_r$/.test(w.part), z = right ? box.max.z + 0.004 : box.min.z - 0.004;
    const c = carriers[w.trailer ? 'trailer' : 'tractor'];
    const mesh = new THREE.Mesh(disc(z, right ? 1 : -1), material(kinds.get(kindOf(w)), c));
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.renderOrder = 2;
    w.steer.add(mesh);
    discs.push(mesh);
  }
  return {
    discs,
    // each frame: how much of the smear shows (by speed) and where the streaks are
    tick(drv, dt) {
      const v = drv.st.v, on = THREE.MathUtils.smoothstep(v, 2.5, 7);
      const w = Math.min(v / TYRE, SPIN_CAP); // as the wheels' own spin (truck-rig.js): toward smaller angles going forward
      for (const c of Object.values(carriers)) {
        c.uOn.value = on;
        c.uAng.value = (c.uAng.value - w * dt) % (Math.PI * 200);
      }
    },
  };
}
