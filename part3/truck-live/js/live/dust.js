// A little road dust off the drive and trailer tyres: soft points left behind in the air (they live in the world, so
// the truck pulls away from them), growing and fading over about two seconds. One draw, a few hundred points.
import * as THREE from 'three';

const N = 1200;
const WHEELS = [[-3.15, 1.25], [-3.15, -1.25], [-16.17, 1.25], [-16.17, -1.25]]; // tyre contact behind each outer rear wheel (x, z)

export function createDust() {
  const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), age = new Float32Array(N).fill(99), seed = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAge', new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  for (let i = 0; i < N; i++) seed[i] = Math.random();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 } },
    vertexShader: `attribute float aAge, aSeed; uniform float uScale; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        float life = clamp(aAge / 2.2, 0., 1.);
        // thin near the lens (a puff a few metres away would be a disc across the picture), capped in size
        vA = (1. - life) * smoothstep(0., .15, aAge) * .07 * smoothstep(4., 11., -mv.z);
        gl_PointSize = min((0.3 + 2.4 * life) * (0.7 + 0.6 * aSeed) * uScale / -mv.z, uScale * .09);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vA;
      void main() { vec2 q = gl_PointCoord - .5; float r = dot(q, q) * 4.; if (r > 1.) discard;
        gl_FragColor = vec4(vec3(.42, .36, .27) * 1.6, vA * (1. - r) * (1. - r)); }`,
    transparent: true, depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  let next = 0, carry = 0;
  const p = new THREE.Vector3();
  return {
    points,
    clear() { age.fill(99); },
    shift(dx, dz) { for (let i = 0; i < N; i++) { pos[i * 3] -= dx; pos[i * 3 + 2] -= dz; } },
    tick(dt, rig, drv) {
      const rate = 150 * Math.min(1.3, (drv.st.v / 28) ** 1.5); // more at speed
      carry += rate * dt;
      while (carry >= 1) {
        carry -= 1;
        const [x, z] = WHEELS[next % WHEELS.length], i = next % N;
        const body = x < -10 ? rig.trailer : rig.tractor, off = x < -10 ? -2.55 : -2.55;
        p.set(x - off - 0.6, 0.15 - (x < -10 ? 1.226 : 0), z).applyMatrix4(body.matrixWorld);
        pos.set([p.x, p.y, p.z], i * 3);
        const k = Math.random();
        // thrown back and up off the tread, a little sideways out from under the truck
        const ps = drv.st.psiT, back = Math.min(1.5, drv.st.v / 20) * 2.2, side = (z > 0 ? 1 : -1) * Math.random() * 0.8;
        vel.set([-Math.cos(ps) * back + Math.sin(ps) * side + (Math.random() - 0.5) * 1.2, 0.4 + k * 1.1, Math.sin(ps) * back + Math.cos(ps) * side + (Math.random() - 0.5) * 1.2], i * 3);
        age[i] = 0;
        next++;
      }
      for (let i = 0; i < N; i++) {
        if (age[i] > 3) continue;
        age[i] += dt;
        const d = Math.exp(-dt * 1.5);
        vel[i * 3] *= d; vel[i * 3 + 1] *= d; vel[i * 3 + 2] *= d;
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aAge.needsUpdate = true;
    },
    setScale(px) { mat.uniforms.uScale.value = px; },
  };
}
