// X-ray scan mode for the inspection view. A glowing wave rolls along the truck: ahead of it the truck is the normal
// model, and in its ragged edge each surface burns away into a cargo-scanner picture (thicker and denser reads
// brighter, with scan-line grain). Hidden objects from vehicles/glb/xray-objects.{glb,json} exist only in this mode;
// as the wave clears one it pauses for a beat (inspect.js frames the shape), its amber rim flares and its marker lands.
// Hidden objects come from xray-objects-2.{glb,json}; the wave runs between the truck's own ends (nose, tail).
// The dissolve is one noise threshold shared by the solid materials (patched) and the X-ray materials, so the two
// pictures meet exactly. Alternate replays run the wave back from tail to nose.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJECTS } from './inspect-data.js';

const SWEEP_S = 5.2;
const RAGGED = 0.6; // how far the burning edge wanders either side of the wave's centre, metres
// how dense each part reads: shells faint, running gear and engine heavy
// (cargo kept faint and see-through, so the hidden shapes are the densest things in the picture)
// (the new cargo is many cartons and the trailer walls are ribbed, so both read fainter than the old blocks did)
const DENSITY = [[/wheel/, 0.9], [/engine|frame|chassis|fifth/, 0.9], [/battery/, 0.8], [/tank/, 0.7], [/pallet|crate|pipes|airbag|strap|load_bar/, 0.07],
  [/floor|bunk|interior/, 0.3], [/stack/, 0.55], [/trailer_(roof|wall|front|door)/, 0.14], [/door|cab|sleeper|hood/, 0.3]];

// world-space value noise; xrPassed > 0 where the wave has passed this point
const NOISE = `
  float xrHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float xrNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(xrHash(i), xrHash(i + vec3(1, 0, 0)), f.x), mix(xrHash(i + vec3(0, 1, 0)), xrHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(xrHash(i + vec3(0, 0, 1)), xrHash(i + vec3(1, 0, 1)), f.x), mix(xrHash(i + vec3(0, 1, 1)), xrHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  uniform float uScanX, uDir, uWave, uTime;
  float xrPassed(vec3 w) {
    float n = xrNoise(w * 1.7) * 0.65 + xrNoise(w * 4.3 + 7.0) * 0.35;
    return uDir * (w.x - uScanX) + (n - 0.5) * 2.0 * ${RAGGED.toFixed(2)};
  }
  vec4 glowOut(vec3 c) { c = max(c, 0.0); return vec4(c, min(1.0, max(c.r, max(c.g, c.b)))); }
  vec3 xrHeat(float k) { return mix(mix(vec3(0.04, 0.31, 0.45), vec3(0.16, 0.71, 0.89), smoothstep(0.0, 0.5, k)), vec3(1.0), smoothstep(0.55, 1.0, k)); }`;

const VERT = `
  varying vec3 vN; varying vec3 vV; varying vec3 vW;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = -mv.xyz;
    vW = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = `
  #include <common>
  ${NOISE}
  uniform float uDensity, uBase, uRim;
  varying vec3 vN; varying vec3 vV; varying vec3 vW;
  void main() {
    float d = uWave > 0.5 ? xrPassed(vW) : 1e3;
    if (d < 0.0) discard;
    float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    float a = uDensity * (uBase + 0.6 * pow(f, 2.0));
    float grain = 0.8 + 0.2 * rand(floor(gl_FragCoord.xy * 0.5) + floor(uTime * 24.0));
    float lines = 0.88 + 0.12 * sin(gl_FragCoord.y * 1.7);
    vec3 col = mix(vec3(0.42, 0.68, 0.84), vec3(0.83, 0.95, 0.99), f) * a * grain * lines;
    float burn = 1.0 - smoothstep(0.0, 0.55, d);
    col += xrHeat(burn) * burn * 1.6;
    col = mix(col, vec3(1.25, 0.86, 0.24), clamp(pow(f, 1.6) * uRim * 0.55, 0.0, 0.92)); // amber rim on a found shape
    gl_FragColor = glowOut(col);
  }`;

// Adds light. The canvas is transparent over the page's own background and the browser composites it as premultiplied
// alpha, so a glow must also add alpha at least as large as its brightest channel: colour written with alpha 0 is
// dropped by the GPU compositor (the scan vanished in a real window while headless Chrome still showed it).
const ADD = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };

function xrayMaterial(shared, density, base = 0.09) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uDensity: { value: density }, uBase: { value: base }, uRim: { value: 0 } },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...ADD,
  });
}

// The solid model's own materials: burn away where the wave has passed, glowing hot just ahead of it.
function patchSolid(mat, shared) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vXw;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvXw = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vXw;\n${NOISE}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float xrD = uWave > 0.5 ? xrPassed(vXw) : -1e3;
        if (xrD > 0.0) discard;
        float xrK = 1.0 - smoothstep(0.0, 0.45, -xrD);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += xrHeat(xrK) * xrK * 3.5;');
  };
  mat.customProgramCacheKey = () => 'xray-burn';
  mat.needsUpdate = true;
}

// Hidden objects: the json lists them (name, kind, label, where, tool, status, material, centre_m, size_m,
// hide_parts); the glb holds their shapes in the truck's own frame. Without the files the scan simply finds nothing.
async function readObjects(base) {
  const r = await fetch(base + OBJECTS + '.json').catch(() => null);
  if (!r?.ok) return { list: [], glb: null };
  const j = await r.json();
  const glb = await new GLTFLoader().loadAsync(base + OBJECTS + '.glb').catch((e) => (console.error(`${OBJECTS}.glb:`, e), null));
  return { list: glb && Array.isArray(j.objects) ? j.objects : [], glb };
}

// The wave itself: three soft sheets of moving noise light, a little apart, so the front has depth.
function waveSheets(shared) {
  const frag = `
    ${NOISE}
    uniform float uSeed, uGlow;
    varying vec2 vUv;
    void main() {
      vec2 p = vUv;
      float n = xrNoise(vec3(p * vec2(3.0, 4.0) + vec2(uSeed, -uTime * 0.9), uTime * 0.35)) * 0.7 + xrNoise(vec3(p * 9.0, uTime + uSeed)) * 0.3;
      float edge = (1.0 - smoothstep(0.18, 0.5, abs(p.x - 0.5))) * (1.0 - smoothstep(0.3, 0.5, abs(p.y - 0.5)));
      float k = edge * (0.35 + 0.9 * n);
      gl_FragColor = glowOut(xrHeat(k) * k * 0.55 * uGlow);
    }`;
  const g = new THREE.Group();
  [-0.45, 0, 0.45].forEach((off, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 6.2).rotateY(Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { ...shared, uSeed: { value: k * 3.7 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: frag, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, ...ADD,
    }));
    m.position.set(off, 2.5, 0);
    m.userData.off = off;
    g.add(m);
  });
  return g;
}

// Sparks and wisps thrown off the front, drifting back over what it has passed.
function sparks(count) {
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d'), grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = grd;
  x.fillRect(0, 0, 64, 64);
  const mat = new THREE.PointsMaterial({ size: 0.22, map: new THREE.CanvasTexture(c), vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, ...ADD });
  // a spark's alpha follows its brightness (see ADD), so a fading spark fades out instead of leaving a dark dot
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <premultiplied_alpha_fragment>',
      'gl_FragColor.rgb *= gl_FragColor.a;\n gl_FragColor.a = min(1.0, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)));');
  };
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  const life = new Float32Array(count).fill(-1), vel = new Float32Array(count * 3);
  const hot = new THREE.Color('#ffffff'), mid = new THREE.Color('#2ab4e2'), cool = new THREE.Color('#0b4f74'), tmp = new THREE.Color();
  let next = 0;
  return {
    pts,
    emit(n, at, dir, spread = [2.6, 1.4]) {
      for (let k = 0; k < n; k++) {
        const i = next;
        next = (next + 1) % count;
        life[i] = 0.6 + Math.random() * 0.9;
        pos.set([at.x + (Math.random() - 0.5) * 0.8, at.y + (Math.random() - 0.5) * spread[0] * 1.6, at.z + (Math.random() - 0.5) * spread[1] * 2], i * 3);
        vel.set([dir * (0.4 + Math.random() * 1.6), 0.2 + Math.random() * 0.9, (Math.random() - 0.5) * 0.6], i * 3);
      }
    },
    tick(dt) {
      for (let i = 0; i < count; i++) {
        if (life[i] <= 0) {
          col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0;
          continue;
        }
        life[i] -= dt;
        for (let a = 0; a < 3; a++) pos[i * 3 + a] += vel[i * 3 + a] * dt;
        vel[i * 3 + 1] *= 1 - dt * 0.6;
        const age = Math.max(0, life[i]);
        tmp.copy(cool).lerp(mid, Math.min(1, age * 1.4)).lerp(hot, Math.max(0, age - 0.8)).multiplyScalar(Math.min(1, age * 1.8));
        col.set([tmp.r, tmp.g, tmp.b], i * 3);
      }
      pts.geometry.attributes.position.needsUpdate = pts.geometry.attributes.color.needsUpdate = true;
    },
  };
}

// onPass(find) is called as the wave clears a hidden shape; hold(s) pauses the wave for that beat.
export function createXray({ scene, root, parts, base, solidMaterials, onPass, ends }) {
  const [NOSE, TAIL] = ends; // three.js x where the wave starts and ends, metres
  const shared = { uScanX: { value: NOSE }, uDir: { value: 1 }, uWave: { value: 0 }, uTime: { value: 0 }, uGlow: { value: 1 } };
  for (const m of solidMaterials) patchSolid(m, shared);

  const twins = [];
  for (const p of parts) {
    const mat = xrayMaterial(shared, (DENSITY.find(([re]) => re.test(p.name)) || [null, 0.6])[1]);
    for (const m of p.meshes) {
      const t = new THREE.Mesh(m.geometry, mat);
      t.visible = false;
      t.raycast = () => {};
      m.add(t);
      twins.push(t);
    }
  }
  const wave = waveSheets(shared);
  wave.visible = false;
  const spark = sparks(700);
  spark.pts.visible = false;
  scene.add(wave, spark.pts);
  const at = new THREE.Vector3();

  const state = { on: false, sweeping: false, x: NOSE, dir: 1, runs: 0, found: [], hidden: [], emit: 0, hold: 0 };

  const ready = readObjects(base).then(({ list, glb }) => {
    const byPart = new Map(parts.map((p) => [p.name, p]));
    state.found = list.map((o, k) => ({ o, k, node: glb.scene.getObjectByName(o.name) })).filter((x) => x.node).map(({ o, k, node }) => {
      root.attach(node); // same frame as the truck, so its world placement carries over
      // a solid, bright body; metal reads denser than organic
      const mat = xrayMaterial(shared, /metal/.test(o.class || o.material || '') ? 0.95 : 0.75, 0.6);
      const line = new THREE.LineBasicMaterial({ color: '#e3a72b', toneMapped: false, transparent: true, depthWrite: false, opacity: 0 });
      node.traverse((m) => {
        if (!m.isMesh) return;
        m.material = mat;
        m.castShadow = false;
        m.raycast = () => {};
        const edge = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 40), line);
        edge.renderOrder = 10; // the amber outline sits over the shape's own glow
        m.add(edge);
      });
      node.visible = false;
      node.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(node), centre = box.getCenter(new THREE.Vector3()), anchor = new THREE.Object3D();
      anchor.position.set(centre.x, box.max.y + 0.9, centre.z); // the pin floats just above, leaving the shape in view
      root.add(anchor);
      for (const name of o.hide_parts || []) if (byPart.has(name)) state.hidden.push(byPart.get(name));
      const size = box.getSize(new THREE.Vector3());
      return { k, node, anchor, centre, size, mat, line, flare: 0, x: centre.x, label: o.label || o.name, kind: o.kind, where: o.where || '', tool: o.tool || 'X-ray scan (sample)', passed: false };
    });
    return state;
  });

  function setWave(x) {
    state.x = x;
    shared.uScanX.value = x;
    wave.position.x = x;
    for (const f of state.found) {
      const passed = state.dir * (x - f.x) <= -(f.size.x / 2 + RAGGED);
      if (passed && !f.passed && state.sweeping) {
        f.flare = 1;
        spark.emit(70, f.centre, state.dir, [0.6, 0.6]);
        onPass?.(f);
      }
      f.passed = passed;
    }
  }

  function show(on) {
    state.on = on;
    for (const t of twins) t.visible = on;
    for (const f of state.found) f.node.visible = on;
    for (const p of state.hidden) p.node.visible = !on;
    for (const p of parts) for (const m of p.meshes) m.castShadow = !on;
    if (!on) {
      state.sweeping = false;
      wave.visible = spark.pts.visible = false;
      shared.uWave.value = 0;
      for (const f of state.found) {
        f.passed = false;
        f.mat.uniforms.uRim.value = 0;
        f.line.opacity = 0;
      }
    }
  }

  return {
    ready,
    get on() {
      return state.on;
    },
    get sweeping() {
      return state.sweeping;
    },
    get found() {
      return state.found;
    },
    // the first run goes nose to tail; replays alternate direction
    start() {
      state.dir = state.runs++ % 2 ? -1 : 1;
      shared.uDir.value = state.dir;
      show(true);
      state.sweeping = true;
      wave.visible = spark.pts.visible = true;
      shared.uWave.value = 1;
      for (const f of state.found) {
        f.passed = false;
        f.mat.uniforms.uRim.value = 0;
        f.line.opacity = 0;
      }
      setWave(state.dir > 0 ? NOSE : TAIL);
    },
    stop: () => show(false),
    hold(s) {
      state.hold = s;
    },
    release() {
      state.hold = 0;
    },
    tick(dt) {
      shared.uTime.value += dt;
      if (!state.on) return;
      spark.tick(dt);
      for (const f of state.found) {
        f.flare = Math.max(0, f.flare - dt * 0.5);
        f.mat.uniforms.uRim.value = f.passed ? 1.1 + 2.2 * f.flare : 0;
        f.line.opacity = f.passed ? 0.85 + 0.15 * f.flare : 0;
      }
      if (!state.sweeping) return;
      shared.uGlow.value += ((state.hold > 0 ? 0.25 : 1) - shared.uGlow.value) * Math.min(1, dt * 4);
      if (state.hold > 0) {
        state.hold -= dt;
        return;
      }
      // a beat at each hidden shape: the wave slows while it crosses one
      const near = state.found.some((f) => Math.abs(state.x - f.x) < 1.1);
      const step = ((NOSE - TAIL) / SWEEP_S) * dt * (near ? 0.35 : 1);
      const x = state.dir > 0 ? Math.max(TAIL, state.x - step) : Math.min(NOSE, state.x + step);
      setWave(x);
      state.emit += dt * 120;
      for (; state.emit >= 1; state.emit--) spark.emit(1, at.set(x, 2.3, 0), state.dir);
      for (const m of wave.children) m.position.x = m.userData.off * state.dir;
      if (x === (state.dir > 0 ? TAIL : NOSE)) {
        state.sweeping = false;
        wave.visible = false;
        setWave(state.dir > 0 ? -1e4 : 1e4); // the whole truck has been passed
      }
    },
  };
}
