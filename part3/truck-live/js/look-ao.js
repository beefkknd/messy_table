// Ambient occlusion as a volume, baked once on the GPU at load: for every 10 cm cell around the truck, how much of the
// sky it sees and from which side (L1 spherical harmonics: mean visibility + mean visible direction). Only parts that
// never move are occluders, so a door, a pallet or a fuel tank picks up the right shade wherever the unpack puts it:
// it is shaded by where it is, not by where it was baked. Two volumes: with the shell (closed body) and without it
// (see-through or shell lifted); the page blends between them.
// After the irradiance volume (Greger et al. 1998) and ambient occlusion fields (Kontkanen & Laine 2005); the
// cosine lobe of an L1 SH is Ramamoorthi & Hanrahan's (2001). Visibility per direction is a shadow-map test.
import * as THREE from 'three';
import { WebGL3DRenderTarget } from 'three';

const DIRS = 96; // sample directions over the sphere
const MAP = 1024; // depth map per direction

// GLSL: fetch the volume at a world point; aoFrom(sample, normal) is the cosine-weighted visibility, 0..1
export const AO_GLSL = `
  uniform highp sampler3D uAoA, uAoB;
  uniform vec3 uAoMin, uAoSize;
  vec4 aoFetch(highp sampler3D t, vec3 p) {   // fades to open sky over the last 0.8 m of the box (not below the ground)
    vec3 e = min(p - uAoMin, uAoMin + uAoSize - p);
    float k = clamp(min(min(e.x, e.z), e.y + 1.0) / 0.8, 0.0, 1.0);
    return mix(vec4(1.0, 0.0, 0.0, 0.0), texture(t, (p - uAoMin) / uAoSize), k);
  }
  float aoFrom(vec4 s, vec3 n) { return clamp(s.x + 2.0 * dot(s.yzw, n), 0.0, 1.0); }`;

const depthMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  vertexShader: 'varying float vD; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
  fragmentShader: 'varying float vD; void main() { gl_FragColor = vec4(vD, 0.0, 0.0, 1.0); }',
});

// one direction's visibility into the cell atlas (nx wide, ny*nz tall: z slices stacked), added to what is there
const accumMat = new THREE.ShaderMaterial({
  uniforms: { uDepth: { value: null }, uVP: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uLook: { value: new THREE.Vector3() },
    uDir: { value: new THREE.Vector3() }, uMin: { value: new THREE.Vector3() }, uCell: { value: 0.1 }, uDim: { value: new THREE.Vector3() }, uW: { value: 1 },
    uBias: { value: 0.03 } },
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform sampler2D uDepth; uniform mat4 uVP; uniform vec3 uEye, uLook, uDir, uMin, uDim; uniform float uCell, uW, uBias;
    void main() {
      vec2 f = floor(gl_FragCoord.xy);
      vec3 i = vec3(f.x, mod(f.y, uDim.y), floor(f.y / uDim.y));
      vec3 p = uMin + (i + 0.5) * uCell;
      vec4 c = uVP * vec4(p, 1.0);
      vec2 uv = c.xy / c.w * 0.5 + 0.5;
      float stored = texture2D(uDepth, uv).r, mine = dot(p - uEye, uLook);
      float v = (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || stored == 0.0 || stored > mine - uBias) ? 1.0 : 0.0;
      gl_FragColor = vec4(v, v * uDir) * uW;
    }`,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
  depthTest: false, depthWrite: false,
});

const copyMat = new THREE.ShaderMaterial({
  uniforms: { uAtlas: { value: null }, uLayer: { value: 0 }, uDim: { value: new THREE.Vector3() } },
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform sampler2D uAtlas; uniform float uLayer; uniform vec3 uDim;
    void main() { gl_FragColor = texelFetch(uAtlas, ivec2(gl_FragCoord.x, gl_FragCoord.y + uLayer * uDim.y), 0); }`,
  depthTest: false, depthWrite: false,
});

function fibonacciSphere(n) {
  const out = [], g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y);
    out.push(new THREE.Vector3(Math.cos(g * i) * r, y, Math.sin(g * i) * r));
  }
  return out;
}

// occluderSets: [meshes for volume A, meshes for volume B]; box: THREE.Box3 to cover; cell: metres.
// scalar: keep only the mean visibility (one half-float channel), for the fine joint volume; map: depth map size.
export function bakeAoVolumes(renderer, occluderSets, box, cell = 0.1, { scalar = false, map = MAP } = {}) {
  const size = box.getSize(new THREE.Vector3()), dim = size.clone().divideScalar(cell).ceil();
  const min = box.min.clone(), full = dim.clone().multiplyScalar(cell);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const flat = new THREE.Scene().add(quad), fcam = new THREE.Camera();
  const depthRT = new THREE.WebGLRenderTarget(map, map, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const centre = min.clone().addScaledVector(full, 0.5), R = full.length() / 2 + 0.5;
  const cam = new THREE.OrthographicCamera(-R, R, R, -R, 0.1, 2 * R + 1);
  const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear,
    shadow: renderer.shadowMap.autoUpdate };
  renderer.shadowMap.autoUpdate = false;
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 0);
  const u = accumMat.uniforms, vp = new THREE.Matrix4();
  u.uMin.value.copy(min);
  u.uDim.value.copy(dim);
  u.uCell.value = cell;
  u.uW.value = 1 / DIRS;
  u.uBias.value = 0.3 * cell;
  const volumes = occluderSets.map((meshes) => {
    const occ = new THREE.Scene();
    occ.overrideMaterial = depthMat;
    for (const m of meshes) {
      const c = new THREE.Mesh(m.geometry);
      c.matrixAutoUpdate = false;
      c.matrix.copy(m.matrixWorld);
      c.matrixWorld.copy(m.matrixWorld);
      c.frustumCulled = false;
      occ.add(c);
    }
    occ.matrixWorldAutoUpdate = false;
    const atlas = new THREE.WebGLRenderTarget(dim.x, dim.y * dim.z, { type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    renderer.setRenderTarget(atlas);
    renderer.clear(true, false, false);
    for (const d of fibonacciSphere(DIRS)) {
      cam.position.copy(centre).addScaledVector(d, R + 0.5);
      cam.up.set(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0);
      cam.lookAt(centre);
      cam.updateMatrixWorld();
      renderer.setRenderTarget(depthRT);
      renderer.clear(true, true, false);
      renderer.render(occ, cam);
      vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      u.uDepth.value = depthRT.texture;
      u.uVP.value.copy(vp);
      u.uEye.value.copy(cam.position);
      u.uLook.value.copy(d).negate();
      u.uDir.value.copy(d);
      quad.material = accumMat;
      renderer.setRenderTarget(atlas);
      renderer.render(flat, fcam);
    }
    // the atlas into a 3D texture, so a material reads it with one filtered fetch
    const vol = new WebGL3DRenderTarget(dim.x, dim.y, dim.z, { depthBuffer: false });
    // the 3D target makes its own texture and drops the options: set them on it
    Object.assign(vol.texture, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter },
      scalar ? { format: THREE.RedFormat } : {});
    quad.material = copyMat;
    copyMat.uniforms.uAtlas.value = atlas.texture;
    copyMat.uniforms.uDim.value.copy(dim);
    for (let z = 0; z < dim.z; z++) {
      copyMat.uniforms.uLayer.value = z;
      renderer.setRenderTarget(vol, z);
      renderer.render(flat, fcam);
    }
    atlas.dispose();
    return vol.texture;
  });
  depthRT.dispose();
  renderer.setRenderTarget(was.target);
  renderer.setClearColor(was.clear, was.alpha);
  renderer.autoClear = was.auto;
  renderer.shadowMap.autoUpdate = was.shadow;
  renderer.shadowMap.needsUpdate = true;
  return { a: volumes[0], b: volumes[1], min, size: full, dim };
}

// The ground's share of the occlusion: a dark film where the truck shelters the floor (wheels, under the trailer and
// cab), read from the same volume. It replaces the two blurred contact patches.
export function groundShade(uniforms, box, strength = 0.42) {
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const m = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uStrength: { value: strength } },
    vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `${AO_GLSL}
      uniform float uShell, uStrength; varying vec3 vW;
      void main() {
        vec3 up = vec3(0.0, 1.0, 0.0);
        float ao = 0.0;
        for (int k = 0; k < 4; k++) { // four taps 0.3 m apart smooth the steps between the bake's directions
          vec2 o = vec2(k == 0 || k == 3 ? 0.15 : -0.15, k < 2 ? 0.15 : -0.15);
          vec3 p = vec3(vW.x + o.x, 0.06, vW.z + o.y);
          ao += 0.25 * mix(aoFrom(aoFetch(uAoB, p), up), aoFrom(aoFetch(uAoA, p), up), uShell);
        }
        float a = smoothstep(0.06, 0.8, 1.0 - ao) * uStrength;
        gl_FragColor = vec4(0.0, 0.0, 0.0, a);
      }`,
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size.x, size.z).rotateX(-Math.PI / 2), m);
  mesh.position.set(c.x, 0.006, c.z);
  mesh.renderOrder = -1;
  return mesh;
}
