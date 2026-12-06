// Turning wheels inside one instanced draw: every wheel vertex carries its hub and 1/radius, every instance its rolled
// distance and steer angle, and the vertex shader spins (about +Z, the vehicle's right) then steers (about +Y, + = left).
import * as THREE from 'three';

const patched = new Map();

const HEAD = /* glsl */ `
attribute vec3 wheelHub;
attribute vec2 wheelSpec; // x: 1 / radius, y: 1 on steering wheels
attribute vec2 wheelTurn; // per instance; x: metres rolled, y: steer angle (rad)
mat3 wheelRotation() {
  float a = -wheelTurn.x * wheelSpec.x, c = cos(a), s = sin(a);
  float t = wheelTurn.y * wheelSpec.y, c2 = cos(t), s2 = sin(t);
  return mat3(c2, 0., -s2, 0., 1., 0., s2, 0., c2) * mat3(c, s, 0., -s, c, 0., 0., 0., 1.);
}
void main() {
  mat3 wR = wheelRotation();`;

// One patched copy per shared material, so all wheel parts of every vehicle type share a handful of programs.
export function wheelMaterial(base) {
  if (patched.has(base)) return patched.get(base);
  const m = base.clone();
  m.name = base.name;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', HEAD)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = wR * objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed = wR * (transformed - wheelHub) + wheelHub;');
  };
  m.customProgramCacheKey = () => 'wheel';
  patched.set(base, m);
  return m;
}

// Per-vertex hub and spec for one wheel's geometry (already placed in vehicle space).
export function tagWheel(geometry, hub, radius, steer) {
  const n = geometry.getAttribute('position').count;
  const hubs = new Float32Array(n * 3), spec = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    hubs.set([hub.x, hub.y, hub.z], i * 3);
    spec[i * 2] = 1 / radius;
    spec[i * 2 + 1] = steer ? 1 : 0;
  }
  geometry.setAttribute('wheelHub', new THREE.BufferAttribute(hubs, 3));
  geometry.setAttribute('wheelSpec', new THREE.BufferAttribute(spec, 2));
  return geometry;
}
