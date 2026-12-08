// Smoke and dust for the breakout: soft camera-facing puffs, all scheduled in advance with an analytic path (start,
// velocity with drag, a rise, growth, fade), drawn instanced in one call. Like the room's pieces they are a pure
// function of the clock uniform, so the cut scene can be scrubbed.
import * as THREE from 'three';

const N = 900;

export function createPuffs() {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('uv', quad.attributes.uv);
  const a = (n) => new THREE.InstancedBufferAttribute(new Float32Array(N * n), n);
  const P0 = a(3), V = a(4), T = a(4), C = a(4);
  geo.setAttribute('aP0', P0);
  geo.setAttribute('aV', V);
  geo.setAttribute('aT', T);
  geo.setAttribute('aC', C);
  geo.instanceCount = 0;
  // uBeam*: the high beams (lab coordinates): a puff inside a cone is lit by it
  const uniforms = { uT: { value: 0 }, uLight: { value: new THREE.Color(1, 1, 1) }, uBeam: { value: 0 }, uBeamA: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uBeamD: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] }, uBeamTan: { value: 0.3 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `attribute vec3 aP0; attribute vec4 aV, aT, aC; uniform float uT, uBeam, uBeamTan; uniform vec3 uBeamA[2], uBeamD[2];
      varying vec2 vUv; varying vec4 vC; varying float vSeed, vLit;
      void main() {
        float age = uT - aT.x, life = aT.y, u = clamp(age / life, 0., 1.);
        float k = aV.w, f = (1. - exp(-k * max(age, 0.))) / k;
        vec3 p = aP0 + vec3(aV.x, 0., aV.z) * f + vec3(0., aV.y * f + .35 * max(age, 0.), 0.);
        float size = mix(aT.z, aT.w, 1. - pow(1. - u, 2.2));
        float alive = step(0., age) * step(age, life);
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        mv.xy += position.xy * size * alive;
        gl_Position = projectionMatrix * mv;
        vUv = uv; vSeed = fract(aP0.x * 7.31 + aP0.z * 3.17);
        vC = vec4(aC.rgb, aC.a * smoothstep(0., .12, u) * (1. - smoothstep(.35, 1., u)));
        vLit = 0.;
        for (int k = 0; k < 2; k++) {
          vec3 q = p - uBeamA[k]; float a = dot(q, uBeamD[k]), r = length(q - uBeamD[k] * a) / (max(a, 0.) * uBeamTan + .3);
          vLit += step(0., a) * exp(-r * r * 1.5) / (1. + a * a * .045);
        }
        vLit *= uBeam;
      }`,
    fragmentShader: `uniform vec3 uLight; varying vec2 vUv; varying vec4 vC; varying float vSeed, vLit;
      void main() {
        vec2 q = vUv - .5; float r = dot(q, q) * 4.;
        if (r > 1.) discard;
        float n = .75 + .25 * sin(atan(q.y, q.x) * 5. + vSeed * 30.) * sqrt(r);
        float a = vC.a * (1. - r) * (1. - r) * n;
        gl_FragColor = vec4(vC.rgb * uLight + vec3(1., .93, .82) * vLit, a);
      }`,
    transparent: true, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  let n = 0;
  return {
    mesh, uniforms,
    // one puff: start p (lab coordinates), velocity v with drag k, at time t0 for `life` s, size s0 -> s1, colour + alpha
    add(p, v, k, t0, life, s0, s1, rgb, alpha) {
      if (n >= N) return;
      P0.setXYZ(n, ...p);
      V.setXYZW(n, ...v, k);
      T.setXYZW(n, t0, life, s0, s1);
      C.setXYZW(n, ...rgb, alpha);
      geo.instanceCount = ++n;
      for (const at of [P0, V, T, C]) at.needsUpdate = true;
    },
    get count() { return n; },
  };
}
