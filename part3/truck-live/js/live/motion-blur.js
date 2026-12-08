// A camera's motion blur for the drive, restrained: each pixel is smeared along how far it moved on screen over the last
// frame (a 180 degree shutter, scaled down), found from the depth buffer and last frame's camera. Pixels inside the
// tractor's or the trailer's box move with that body instead, so the truck stays sharp in a tracking shot while the road,
// rail and rock going by streak. Samples nearer the camera than the pixel are not gathered, so the truck never smears
// into what passes behind it. Positions are kept relative to the camera for precision; the render origin's steps and
// the cuts are handled by the caller (shift, cut).
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const AMOUNT = 0.38; // of the frame's travel (0.5 would be a film camera's 180 degree shutter)
const MAX = 0.035; // longest streak, in screen widths
const TAPS = 9;

export function createMotionBlur(camera, rig) {
  const boxes = [rig.tractor, rig.trailer].map((g) => {
    const p = g.position.clone(), q = g.quaternion.clone();
    g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(g, true).expandByScalar(0.25);
    g.position.copy(p); g.quaternion.copy(q); g.updateMatrixWorld(true);
    return b;
  });
  const uniforms = {
    tColor: { value: null }, tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamRot: { value: new THREE.Matrix3() },
    uPrev: { value: new THREE.Matrix4() }, uBodyInv: { value: [new THREE.Matrix4(), new THREE.Matrix4()] }, uBodyPrev: { value: [new THREE.Matrix4(), new THREE.Matrix4()] },
    uBoxMin: { value: boxes.map((b) => b.min) }, uBoxMax: { value: boxes.map((b) => b.max) }, uNear: { value: 0.3 }, uFar: { value: 1000 },
    uAmount: { value: AMOUNT }, uAspect: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      uniform sampler2D tColor, tDepth; uniform mat4 uInvProj, uPrev, uBodyInv[2], uBodyPrev[2]; uniform mat3 uCamRot;
      uniform vec3 uBoxMin[2], uBoxMax[2]; uniform float uNear, uFar, uAmount, uAspect;
      varying vec2 vUv;
      float viewZ(float d) { return uNear * uFar / (d * (uNear - uFar) + uFar); }
      void main() {
        vec4 c0 = texture2D(tColor, vUv);
        float d = texture2D(tDepth, vUv).x;
        vec4 v = uInvProj * vec4(vUv * 2. - 1., d * 2. - 1., 1.);
        vec3 p = uCamRot * (v.xyz / v.w);              // world offset from the camera
        vec4 q = uPrev * vec4(p, 1.);
        for (int k = 0; k < 2; k++) {
          vec3 l = (uBodyInv[k] * vec4(p, 1.)).xyz;
          if (all(greaterThan(l, uBoxMin[k])) && all(lessThan(l, uBoxMax[k]))) q = uBodyPrev[k] * vec4(l, 1.);
        }
        vec2 prev = q.xy / max(q.w, 1e-4) * .5 + .5;
        vec2 vel = (vUv - prev) * uAmount;
        float len = length(vel * vec2(uAspect, 1.));
        if (q.w <= 0. || len < .0006) { gl_FragColor = c0; return; }
        vel *= min(1., ${MAX.toFixed(4)} * uAspect / len);
        float z0 = viewZ(d);
        vec3 sum = c0.rgb; float n = 1.;
        for (int i = 0; i < ${TAPS}; i++) {
          if (i == ${TAPS >> 1}) continue;
          vec2 u = vUv + vel * (float(i) / ${(TAPS - 1).toFixed(1)} - .5);
          float ok = step(z0 - .3 - z0 * .02, viewZ(texture2D(tDepth, u).x));
          sum += texture2D(tColor, u).rgb * ok; n += ok;
        }
        gl_FragColor = vec4(sum / n, c0.a);
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new FullScreenQuad(mat);

  class MotionBlurPass extends Pass {
    render(renderer, writeBuffer, readBuffer) {
      uniforms.tColor.value = readBuffer.texture;
      uniforms.tDepth.value = readBuffer.depthTexture;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      quad.render(renderer);
    }
  }
  const pass = new MotionBlurPass();

  // last frame's view-projection and body matrices (render space)
  const prevVP = new THREE.Matrix4(), prevBody = [new THREE.Matrix4(), new THREE.Matrix4()], m = new THREE.Matrix4(), t = new THREE.Matrix4();
  let have = false;
  const bodies = [rig.tractor, rig.trailer];
  return {
    pass,
    // before a frame's update: remember where things are now
    capture() {
      camera.updateMatrixWorld();
      prevVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      bodies.forEach((g, k) => prevBody[k].copy(g.matrixWorld));
      have = true;
    },
    // the render origin moved by (dx, dz): last frame's positions in today's coordinates
    shift(dx, dz) {
      if (!have) return;
      prevVP.multiply(t.makeTranslation(dx, 0, dz));
      bodies.forEach((g, k) => prevBody[k].premultiply(t.makeTranslation(-dx, 0, -dz)));
    },
    // a cut or a jump: nothing to smear this frame
    cut() { have = false; },
    // just before drawing: this frame's matrices
    prepare(aspect) {
      camera.updateMatrixWorld();
      if (!have) this.capture();
      const cp = camera.position;
      uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      uniforms.uCamRot.value.setFromMatrix4(camera.matrixWorld);
      uniforms.uPrev.value.copy(prevVP).multiply(t.makeTranslation(cp.x, cp.y, cp.z));
      bodies.forEach((g, k) => {
        uniforms.uBodyInv.value[k].copy(m.copy(g.matrixWorld).invert()).multiply(t.makeTranslation(cp.x, cp.y, cp.z));
        uniforms.uBodyPrev.value[k].multiplyMatrices(prevVP, prevBody[k]);
      });
      uniforms.uNear.value = camera.near;
      uniforms.uFar.value = camera.far;
      uniforms.uAspect.value = aspect;
    },
  };
}
