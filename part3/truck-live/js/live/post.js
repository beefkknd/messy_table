// The image chain for the drive: the scene in HDR with 4x MSAA, a restrained motion blur (drive only; motion-blur.js),
// bloom on the brightest things only (sun, glints on the sea and chrome, lamps), the camera's white balance, Khronos
// Neutral tone mapping (it keeps the white trailer white and the blue cab blue, as in
// the lab), then a soft S-curve, a touch of saturation, a vignette and fine grain. After Leon Lin's open-water chain
// (AgX + S-curve + bloom + grain; research/kb tech-film-image-chain); Neutral replaces AgX here for the truck's paint.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createMotionBlur } from './motion-blur.js';

const Grade = {
  uniforms: { tDiffuse: { value: null }, uSeed: { value: 0 }, uGrain: { value: 0.022 }, uAspect: { value: 1 }, uMix: { value: 1 },
    uSmear: { value: new THREE.Vector2() } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  // uMix: 0 leaves the picture as rendered (the lab page's own look, where the breakout starts), 1 the full grade.
  // uSmear: a streak along this screen vector (uv) for a whip pan.
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uSeed, uGrain, uAspect, uMix; uniform vec2 uSmear; varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      if (dot(uSmear, uSmear) > 0.) {
        vec3 a = vec3(0.);
        for (int i = 0; i < 12; i++) a += texture2D(tDiffuse, vUv + uSmear * (float(i) / 11. - .5)).rgb;
        c.rgb = a / 12.;
      }
      vec3 o = c.rgb;
      vec3 s = c.rgb * c.rgb * (3. - 2. * c.rgb);
      c.rgb = mix(c.rgb, s, .28);
      float l = dot(c.rgb, vec3(.2126, .7152, .0722));
      c.rgb = max(mix(vec3(l), c.rgb, 1.07), 0.);
      vec2 q = (vUv - .5) * vec2(uAspect, 1.);
      c.rgb *= 1. - .22 * pow(dot(q, q) * 1.2, 1.3);
      c.rgb += (h(vUv * 1000.) - .5) * uGrain * (1. - l * .5);
      c.rgb = mix(o, c.rgb, uMix);
      gl_FragColor = c;
    }`,
};

export function createPost(renderer, scene, camera, rig) {
  // depth kept (resolved from the multisampled buffer) for the motion blur
  const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(2, 2) });
  const composer = new EffectComposer(renderer, target);
  const bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.22, 0.45, 2.2);
  const grade = new ShaderPass(Grade);
  // white balance, in linear light before the tone map (a camera's, not a grade's): gains from live.js, faded in with uMix
  const output = new OutputPass(), wb = new THREE.Vector3(1, 1, 1), uWB = { value: new THREE.Vector3(1, 1, 1) };
  output.uniforms.uWB = uWB;
  output.material.fragmentShader = output.material.fragmentShader
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse; uniform vec3 uWB;')
    .replace('gl_FragColor = texture2D( tDiffuse, vUv );', 'gl_FragColor = texture2D( tDiffuse, vUv ); gl_FragColor.rgb *= uWB;');
  const mb = createMotionBlur(camera, rig);
  mb.pass.enabled = false; // the drive turns it on (live.js); the breakout keeps its own look
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(mb.pass);
  composer.addPass(bloom);
  composer.addPass(output);
  composer.addPass(grade);
  let n = 0;
  return {
    composer, bloom, grade, wb, mb,
    setSize(w, h, ratio) {
      composer.setPixelRatio(ratio);
      composer.setSize(w, h);
      grade.uniforms.uAspect.value = w / h;
    },
    render() {
      grade.uniforms.uSeed.value = (n++ % 97) * 1.37;
      uWB.value.set(1, 1, 1).lerp(wb, grade.uniforms.uMix.value);
      if (mb.pass.enabled) mb.prepare(grade.uniforms.uAspect.value);
      composer.render();
    },
  };
}
