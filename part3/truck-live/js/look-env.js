// A daylight studio built in code for reflections and soft fill: a pale sky, a long overhead softbox, two tall side
// strips, a warm key card toward the sun, a grey horizon line and a light floor that bounces up. Paint, chrome, wheels
// and glass are only as convincing as what they reflect (RoomEnvironment is a grey box). Rendered once into a PMREM.
// The sky and sun are parameters so an outdoor stage can feed its own sky in later.
import * as THREE from 'three';

const DOME = `
  uniform vec3 uSun, uSky, uZenith, uFloor;
  varying vec3 vDir;
  float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
  vec2 ss(vec2 a, vec2 b, vec2 x) { vec2 t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
  float box(vec3 d, vec3 c, vec3 ax, vec3 ay, vec2 hw, float soft) {   // a soft-edged rectangle seen in direction c
    float k = dot(d, c);
    if (k <= 0.0) return 0.0;
    vec2 q = vec2(dot(d, ax), dot(d, ay)) / k;
    vec2 e = ss(hw, hw - soft, abs(q));
    return e.x * e.y;
  }
  void main() {
    vec3 d = normalize(vDir);
    float up = d.y;
    vec3 c = mix(uSky, uZenith, ss(0.0, 0.7, up));
    c *= mix(1.0, 0.7, ss(0.05, 0.2, up) * ss(0.55, 0.3, up));             // a dimmer ring of studio wall between floor and lights
    c = mix(c, uSky * 0.45, ss(0.07, 0.0, up) * step(0.0, up));              // a dark horizon line: chrome and glass get contrast
    vec3 floorC = mix(uFloor * 0.6, uFloor, ss(-0.1, -0.6, up));             // floor: darker far off, lighter below (the bounce)
    floorC = mix(floorC, uSky * 0.45, ss(-0.04, 0.0, up));
    c = up >= 0.0 ? c : floorC;
    // overhead softbox, long along the truck (x): one clean highlight line down roofs, tanks and stacks
    c += vec3(1.0, 0.99, 0.97) * 4.0 * box(d, vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), vec2(1.6, 0.42), 0.35);
    // tall strips either side, low: vertical highlights on the cab corners and wheels
    c += vec3(0.95, 0.97, 1.0) * 5.0 * box(d, normalize(vec3(0.25, 0.3, 1.0)), vec3(1.0, 0.0, -0.25), vec3(0.0, 1.0, 0.0), vec2(0.1, 0.55), 0.08);
    c += vec3(0.95, 0.97, 1.0) * 3.5 * box(d, normalize(vec3(-0.35, 0.3, -1.0)), vec3(1.0, 0.0, -0.35), vec3(0.0, 1.0, 0.0), vec2(0.1, 0.55), 0.08);
    // warm key card toward the sun
    vec3 ax = normalize(cross(uSun, vec3(0.0, 1.0, 0.0))), ay = cross(ax, uSun);
    c += vec3(1.0, 0.95, 0.86) * 4.5 * box(d, uSun, ax, ay, vec2(0.38, 0.26), 0.2);
    gl_FragColor = vec4(c, 1.0);
  }`;

export function studioEnvironment(renderer, { sun = new THREE.Vector3(-4, 22, 14), sky = '#c9d3dc', zenith = '#eef3f8', floor = '#bdbab4' } = {}) {
  const lin = (hex) => new THREE.Color(hex); // Color() converts sRGB hex to the working (linear) space
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 96, 48), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sun.clone().normalize() }, uSky: { value: lin(sky) }, uZenith: { value: lin(zenith) }, uFloor: { value: lin(floor) } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: DOME, side: THREE.BackSide, depthWrite: false,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(scene, 0, 0.1, 100).texture;
  pmrem.dispose();
  scene.traverse((o) => o.isMesh && (o.geometry.dispose(), o.material.dispose()));
  return tex;
}
