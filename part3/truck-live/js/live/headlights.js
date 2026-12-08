// The truck's high beams for the dark lab: two spot lights from the headlamp lenses (they light the floor, the door and
// whatever is ahead), the beams themselves made visible in the room's dust and exhaust haze, and the glare of the lamps
// toward a camera that faces them. The beams and the glare are one full-screen pass after the scene is drawn: each
// pixel marches its view ray through the two cones up to the depth of what it sees (so the floor and the door cut the
// beams where they really meet them), and adds a glow and a streak where an unhidden lamp faces the camera.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const ANGLE = 0.3; // cone half-angle (rad): the light's, and the visible beam's edge
const LEN = 34; // how far the visible beam is marched (m)
const COLOR = new THREE.Color(1, 0.93, 0.82); // halogen white
const CANDELA = 400; // per lamp at full beam (three.js physical units; the sun here is 4.2)
const STEPS = 24;

export function createHeadlights(rig, camera, composer) {
  const lamps = findLamps(rig);
  // the tractor's lenses get a material of their own: the trailer's reversing lamps share the headlights' material, and
  // only the front should blaze (the drive's lampOn still sets both)
  let lens = null;
  rig.sprungT.traverse((o) => {
    if (!o.isMesh || o.material.name !== 'veh-headlights') return;
    lens ??= o.material.clone();
    o.material = lens;
  });
  const lampOn = rig.lampOn, DRIVE_GLOW = 4, labGlow = lens.emissiveIntensity;
  rig.lampOn = (on) => { lampOn(on); lens.emissiveIntensity = on ? DRIVE_GLOW : labGlow; };
  const aim = new THREE.Vector3(1, -0.025, 0).normalize();
  const spots = lamps.map((p) => {
    const s = new THREE.SpotLight(COLOR, 0, 0, ANGLE, 0.55, 2);
    s.position.copy(p);
    s.target.position.copy(p).addScaledVector(aim, 20);
    rig.sprungT.add(s, s.target);
    return s;
  });
  // the beams' own light thrown back off the floor ahead of the cab (it moves with the pool of light)
  const bounce = new THREE.SpotLight(COLOR, 0, 0, 1.2, 1, 2), ahead = Math.max(...lamps.map((p) => p.x));
  bounce.position.set(ahead + 6, 0.35, 0);
  bounce.target.position.set(ahead - 2, 1.6, 0);
  rig.sprungT.add(bounce, bounce.target);
  const uniforms = {
    tColor: { value: null }, tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamRot: { value: new THREE.Matrix3() },
    uCam: { value: new THREE.Vector3() }, uLamp: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uAxis: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uLampUv: { value: [new THREE.Vector2(), new THREE.Vector2()] }, uLampZ: { value: [0, 0] }, uFacing: { value: [0, 0] },
    uNear: { value: 0.3 }, uFar: { value: 1000 }, uTan: { value: Math.tan(ANGLE) }, uLen: { value: LEN }, uBeam: { value: 0 }, uGlare: { value: 0 },
    uTime: { value: 0 }, uAspect: { value: 1 }, uColor: { value: COLOR.clone() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      uniform sampler2D tColor, tDepth; uniform mat4 uInvProj; uniform mat3 uCamRot; uniform vec3 uCam, uLamp[2], uAxis[2], uColor;
      uniform vec2 uLampUv[2]; uniform float uLampZ[2], uFacing[2], uNear, uFar, uTan, uLen, uBeam, uGlare, uTime, uAspect;
      varying vec2 vUv;
      float viewZ(float d) { return uNear * uFar / (d * (uNear - uFar) + uFar); }
      float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
      float vnoise(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      void main() {
        vec4 c = texture2D(tColor, vUv);
        float d = texture2D(tDepth, vUv).x;
        vec4 v = uInvProj * vec4(vUv * 2. - 1., d * 2. - 1., 1.);
        vec3 pv = v.xyz / v.w;
        vec3 rd = normalize(uCamRot * pv);   // the view ray, world directions, from the camera
        float tMax = length(pv);
        float j = hash(vec3(gl_FragCoord.xy, fract(uTime * 7.)));
        vec3 acc = vec3(0.);
        if (uBeam > 0.) for (int k = 0; k < 2; k++) {
          vec3 A = uLamp[k] - uCam, D = uAxis[k];
          vec3 C = A + D * (uLen * .5);
          float R2 = uLen * uLen * (.25 + uTan * uTan), b = dot(C, rd), h = b * b - dot(C, C) + R2;
          if (h <= 0.) continue;
          h = sqrt(h);
          float t0 = max(b - h, 0.), t1 = min(b + h, tMax);
          // the part of the ray inside the cone: around its closest approach to the axis, as wide as the cone is there
          // (along the whole sphere when the ray runs nearly down the beam)
          float vd = dot(rd, D), w = 1. - vd * vd;
          float ta = w > 1e-4 ? (dot(A, rd) - vd * dot(A, D)) / w : t0;
          float sa = clamp(dot(rd * ta - A, D), 0., uLen), hw = (sa * uTan + .3) * 1.6 / sqrt(max(w, 1e-4));
          t0 = max(t0, ta - hw); t1 = min(t1, ta + hw);
          if (t1 <= t0) continue;
          float dt = (t1 - t0) / ${STEPS}., s = 0.;
          for (int i = 0; i < ${STEPS}; i++) {
            vec3 p = rd * (t0 + (float(i) + j) * dt), q = p - A;
            float a = dot(q, D);
            if (a <= 0.) continue;
            float r = length(q - D * a) / (a * uTan + .04);
            float n = vnoise((p + uCam) * vec3(.9, 1.3, .9) + vec3(.13, -.21, .07) * uTime) * .65 + vnoise((p + uCam) * 3.1 - vec3(0., .4, 0.) * uTime) * .35;
            float prof = .2 * smoothstep(1.1, .6, r) + .8 * exp(-r * r * 3.5);
            s += prof * (.45 + 1.1 * n * n) / (1. + a * a * .015);
          }
          // forward scattering: brightest looking back up the beam (Henyey-Greenstein, g = .4)
          float ct = dot(D, -rd), ph = .84 / pow(1.16 - .8 * ct, 1.5) * mix(.35, 1., smoothstep(-.7, .2, ct));
          acc += s * dt * ph;
        }
        c.rgb += uColor * acc * uBeam;
        // glare of each lamp that faces the camera and is not hidden
        if (uGlare > 0.) for (int k = 0; k < 2; k++) {
          if (uFacing[k] <= 0.) continue;
          float vis = step(uLampZ[k] - .35, viewZ(texture2D(tDepth, uLampUv[k]).x));
          vec2 dd = (vUv - uLampUv[k]) * vec2(uAspect, 1.);
          float r2 = dot(dd, dd);
          float g = exp(-r2 * 9000.) * 14. + exp(-sqrt(r2) * 30.) * .5 + exp(-abs(dd.y) * 300.) * exp(-abs(dd.x) * 4.) * .9;
          c.rgb += uColor * g * vis * uFacing[k] * uGlare;
        }
        gl_FragColor = c;
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new FullScreenQuad(mat);
  class BeamPass extends Pass {
    render(renderer, writeBuffer, readBuffer) {
      uniforms.tColor.value = readBuffer.texture;
      uniforms.tDepth.value = readBuffer.depthTexture;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      quad.render(renderer);
    }
  }
  const pass = new BeamPass();
  pass.enabled = false;
  composer.insertPass(pass, 1); // straight after the scene, while its depth is this frame's

  const w = new THREE.Vector3(), ax = new THREE.Vector3(), toCam = new THREE.Vector3(), ndc = new THREE.Vector3();
  const lampsWorld = [new THREE.Vector3(), new THREE.Vector3()], axesWorld = [new THREE.Vector3(), new THREE.Vector3()];
  return {
    lamps, spots, pass, uniforms,
    // the lenses' glow, k times their driving glow
    lens(k) { lens.emissiveIntensity = DRIVE_GLOW * k; },
    lampsWorld, axesWorld,
    // beam: 0..1 how far on the high beams are; haze: how thick the air is (visible beam strength); glare 0..1
    set({ beam = 0, haze = 0, glare = beam, t = 0, aspect = 1 }) {
      for (const s of spots) s.intensity = CANDELA * beam;
      bounce.intensity = 12 * beam;
      uniforms.uBeam.value = haze * beam;
      uniforms.uGlare.value = glare;
      uniforms.uTime.value = t;
      uniforms.uAspect.value = aspect;
      pass.enabled = beam > 0 && (haze > 0 || glare > 0);
    },
    // just before drawing: lamps and camera this frame
    prepare() {
      camera.updateMatrixWorld();
      rig.sprungT.updateMatrixWorld();
      uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      uniforms.uCamRot.value.setFromMatrix4(camera.matrixWorld);
      uniforms.uCam.value.copy(camera.position);
      uniforms.uNear.value = camera.near;
      uniforms.uFar.value = camera.far;
      ax.copy(aim).transformDirection(rig.sprungT.matrixWorld);
      lamps.forEach((p, k) => {
        w.copy(p).applyMatrix4(rig.sprungT.matrixWorld);
        lampsWorld[k].copy(w);
        axesWorld[k].copy(ax);
        uniforms.uLamp.value[k].copy(w);
        uniforms.uAxis.value[k].copy(ax);
        ndc.copy(w).project(camera);
        uniforms.uLampUv.value[k].set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
        toCam.copy(camera.position).sub(w);
        const dist = toCam.length();
        uniforms.uLampZ.value[k] = -w.applyMatrix4(camera.matrixWorldInverse).z;
        // facing: how nearly the camera looks back along the beam (and the lamp is on screen, in front of the camera)
        const f = toCam.divideScalar(dist).dot(ax), on = Math.abs(ndc.x) < 1.2 && Math.abs(ndc.y) < 1.2 && ndc.z < 1;
        uniforms.uFacing.value[k] = on ? THREE.MathUtils.smoothstep(f, 0.35, 0.97) ** 1.5 : 0;
      });
    },
  };
}

// the headlamp lenses, left and right: the front-most vertices of the headlights' material (tractor sprung frame)
function findLamps(rig) {
  const pts = [[], []], v = new THREE.Vector3();
  rig.sprungT.updateMatrixWorld(true);
  const inv = rig.sprungT.matrixWorld.clone().invert();
  rig.sprungT.traverse((o) => {
    if (!o.isMesh || o.material.name !== 'veh-headlights') return;
    const p = o.geometry.attributes.position, m = inv.clone().multiply(o.matrixWorld);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); pts[v.z < 0 ? 0 : 1].push(v.clone()); }
  });
  return pts.map((list) => {
    if (!list.length) throw new Error('no headlamps on the truck');
    const xmax = Math.max(...list.map((p) => p.x)), front = list.filter((p) => p.x > xmax - 0.08);
    return front.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(front.length).add(new THREE.Vector3(0.02, 0, 0));
  });
}
