// Sky, sun and haze from one single-scattering atmosphere (Rayleigh + Mie, Nishita et al. 1993), after the study's
// procedural-world trial. The sun stays put in the world (the world never turns under the camera), so the sky is
// marched once at load into a cube: the background reads it, the environment light is a PMREM of it with the coast
// painted below the horizon (sea toward the sun, golden hills inland), and the haze on every material fades toward that
// sky's own horizon colour. A per-pixel march costs ~16x6 exponentials; the haze here is one exp() and a table read.
// One sky for background, light and haze: Leon Lin's rule in Mont-Saint-Michel and open-water (research/kb).
import * as THREE from 'three';

// bO: ozone absorption, twice Hillaire's (2020) for a richer dusk, a tent 10..40 km up. Without it a low sun's sky goes yellow-green at the horizon;
// with it the horizon is gold to peach and the zenith stays blue.
const ATMO = { Re: 6360e3, Ra: 6420e3, Hr: 8000, Hm: 1200, bR: [5.8e-6, 13.5e-6, 33.1e-6], bM: 11e-6, g: 0.78, sun: 22,
  bO: [1.3e-6, 3.76e-6, 0.17e-6] };
const ozone = (h) => Math.max(0, 1 - Math.abs(h - 25000) / 15000);
const HAZE = { k: 5 }; // ground haze: thicker than the column average (marine air)

// sun: 9 degrees up, 78 degrees right of the mean heading (+x): low over the sea (+z), a little ahead
export function sunDirection(elev = 9, az = 78) {
  const e = THREE.MathUtils.degToRad(elev), a = THREE.MathUtils.degToRad(az);
  return new THREE.Vector3(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a));
}

const f = (x) => x.toFixed(9);
const v3 = (a) => `vec3(${a.map(f).join(',')})`;
const ATMO_GLSL = `
const float AT_RE = ${f(ATMO.Re)}, AT_RA = ${f(ATMO.Ra)}, AT_HR = ${f(ATMO.Hr)}, AT_HM = ${f(ATMO.Hm)};
const vec3 AT_BR = ${v3(ATMO.bR)}, AT_BO = ${v3(ATMO.bO)};
float atOz(float h) { return max(0., 1. - abs(h - 25000.) / 15000.); }
const float AT_PI = 3.14159265, AT_BM = ${f(ATMO.bM)}, AT_G = ${f(ATMO.g)}, AT_SUN = ${f(ATMO.sun)};
float atRayExit(vec3 ro, vec3 rd, float r) { float b = dot(ro, rd), c = dot(ro, ro) - r * r; return -b + sqrt(max(b * b - c, 0.)); }
vec3 atMarch(vec3 ro, vec3 rd, float tmax, vec3 sd, out vec3 T) {
  const int NV = 24, NL = 8;
  float seg = tmax / float(NV), odR = 0., odM = 0., odO = 0.;
  vec3 sR = vec3(0.), sM = vec3(0.);
  for (int i = 0; i < NV; i++) {
    vec3 p = ro + rd * (seg * (float(i) + .5));
    float h = max(length(p) - AT_RE, 0.), hr = exp(-h / AT_HR) * seg, hm = exp(-h / AT_HM) * seg;
    odR += hr; odM += hm; odO += atOz(h) * seg;
    float sl = atRayExit(p, sd, AT_RA) / float(NL), lR = 0., lM = 0., lO = 0.;
    for (int j = 0; j < NL; j++) {
      float hl = length(p + sd * (sl * (float(j) + .5))) - AT_RE;
      lR += exp(-max(hl, 0.) / AT_HR) * sl; lM += exp(-max(hl, 0.) / AT_HM) * sl; lO += atOz(hl) * sl;
    }
    vec3 att = exp(-(AT_BR * (odR + lR) + AT_BM * 1.1 * (odM + lM) + AT_BO * (odO + lO)));
    sR += att * hr; sM += att * hm;
  }
  T = exp(-(AT_BR * odR + AT_BM * 1.1 * odM + AT_BO * odO));
  float mu = dot(rd, sd), g2 = AT_G * AT_G;
  float pR = 3. / (16. * AT_PI) * (1. + mu * mu);
  float pM = 3. / (8. * AT_PI) * (1. - g2) * (1. + mu * mu) / ((2. + g2) * pow(1. + g2 - 2. * AT_G * mu, 1.5));
  return AT_SUN * (sR * AT_BR * pR + sM * AT_BM * pM);
}`;

// The same march on the CPU, for the sun's colour at the ground and to calibrate the haze to the sky.
function march(rd, sd, nv = 48, nl = 16) {
  const ro = [0, ATMO.Re + 2, 0];
  const exit = (o, d, r) => { const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2], c = o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - r * r; return -b + Math.sqrt(Math.max(b * b - c, 0)); };
  const len = (p) => Math.hypot(p[0], p[1], p[2]);
  const tmax = exit(ro, rd, ATMO.Ra), seg = tmax / nv;
  let odR = 0, odM = 0, odO = 0;
  const sR = [0, 0, 0], sM = [0, 0, 0];
  for (let i = 0; i < nv; i++) {
    const p = ro.map((o, k) => o + rd[k] * seg * (i + 0.5));
    const h = Math.max(len(p) - ATMO.Re, 0), hr = Math.exp(-h / ATMO.Hr) * seg, hm = Math.exp(-h / ATMO.Hm) * seg;
    odR += hr; odM += hm; odO += ozone(h) * seg;
    const sl = exit(p, sd, ATMO.Ra) / nl;
    let lR = 0, lM = 0, lO = 0;
    for (let j = 0; j < nl; j++) {
      const q = p.map((o, k) => o + sd[k] * sl * (j + 0.5)), hl = Math.max(len(q) - ATMO.Re, 0);
      lR += Math.exp(-hl / ATMO.Hr) * sl; lM += Math.exp(-hl / ATMO.Hm) * sl; lO += ozone(hl) * sl;
    }
    for (let k = 0; k < 3; k++) {
      const att = Math.exp(-(ATMO.bR[k] * (odR + lR) + ATMO.bM * 1.1 * (odM + lM) + ATMO.bO[k] * (odO + lO)));
      sR[k] += att * hr; sM[k] += att * hm;
    }
  }
  const mu = rd[0] * sd[0] + rd[1] * sd[1] + rd[2] * sd[2], g2 = ATMO.g ** 2;
  const pR = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const pM = ((3 / (8 * Math.PI)) * (1 - g2) * (1 + mu * mu)) / ((2 + g2) * Math.pow(1 + g2 - 2 * ATMO.g * mu, 1.5));
  return [0, 1, 2].map((k) => ATMO.sun * (sR[k] * ATMO.bR[k] * pR + sM[k] * ATMO.bM * pM));
}

// colour of sunlight at the ground (transmittance along the sun ray)
export function sunColor(sd) {
  const ro = new THREE.Vector3(0, ATMO.Re + 2, 0), n = 64;
  const b = ro.dot(sd), c = ro.lengthSq() - ATMO.Ra ** 2, t = -b + Math.sqrt(b * b - c), seg = t / n;
  let odR = 0, odM = 0, odO = 0;
  for (let i = 0; i < n; i++) {
    const h = ro.clone().addScaledVector(sd, seg * (i + 0.5)).length() - ATMO.Re;
    odR += Math.exp(-h / ATMO.Hr) * seg;
    odM += Math.exp(-h / ATMO.Hm) * seg;
    odO += ozone(h) * seg;
  }
  const T = ATMO.bR.map((bR, k) => Math.exp(-(bR * odR + ATMO.bM * 1.1 * odM + ATMO.bO[k] * odO)));
  return new THREE.Color(T[0], T[1], T[2]);
}

// Haze: a homogeneous layer near the ground, T = exp(-beta d). What it tends to far away is the marched sky itself,
// 1 degree above the horizon, tabulated by azimuth from the sun (16 steps): far hills and the sea's edge melt into the
// sky exactly, at any azimuth.
const HAZE_N = 16;
function hazeTable(sd) {
  const s = [sd.x, sd.y, sd.z], e = THREE.MathUtils.degToRad(1), az0 = Math.atan2(sd.z, sd.x);
  const out = [];
  for (let i = 0; i < HAZE_N; i++) {
    const a = az0 + (Math.PI * i) / (HAZE_N - 1);
    out.push(march([Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)], s));
  }
  return out;
}

// GLSL: apHaze(colour, world-space view direction, distance in metres)
export function hazeGlsl(sd) {
  const table = hazeTable(sd), bR = ATMO.bR.map((b) => b * HAZE.k), bM = ATMO.bM * HAZE.k;
  return `
const vec3 AP_SD = ${v3([sd.x, sd.y, sd.z])};
const vec3 AP_BT = ${v3(bR.map((b) => b + bM * 1.11))};
const vec3 AP_SKY[${HAZE_N}] = vec3[](${table.map(v3).join(', ')});
vec3 apHaze(vec3 c, vec3 rd, float dist) {
  vec3 T = exp(-AP_BT * dist);
  vec2 h = normalize(rd.xz + vec2(1e-5, 0.)), sh = normalize(AP_SD.xz);
  float x = acos(clamp(dot(h, sh), -1., 1.)) / 3.14159265 * ${(HAZE_N - 1).toFixed(1)};
  int i = int(min(floor(x), ${(HAZE_N - 2).toFixed(1)}));
  vec3 Linf = mix(AP_SKY[i], AP_SKY[i + 1], x - float(i));
  return c * T + Linf * (1. - T);
}`;
}

// Replace three's fog with the haze (before any live material compiles). Only materials drawn in a scene with fog
// set take this path (USE_FOG), so the inspection scene, which has none, is unchanged.
export function installHaze(sd) {
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vApV;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\nvApV = mvPosition.xyz;\n#endif';
  C.fog_pars_fragment = `#ifdef USE_FOG\nvarying vec3 vApV;\n${hazeGlsl(sd)}\n#endif`;
  C.fog_fragment = `#ifdef USE_FOG
  gl_FragColor.rgb = apHaze(gl_FragColor.rgb, normalize((vec4(vApV, 0.) * viewMatrix).xyz), length(vApV));
#endif`;
}

// clouds: a thin deck of streaky cirrus far up, lit gold toward the sun
const CLOUDS = `
float cH(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float cN(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(cH(i), cH(i + vec2(1, 0)), u.x), mix(cH(i + vec2(0, 1)), cH(i + vec2(1, 1)), u.x), u.y); }
float cF(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * cN(p); p = p * 2.07 + vec2(3.1, 1.7); a *= .5; } return s; }
vec4 clouds(vec3 rd, vec3 sd, vec3 sunC) {
  if (rd.y < 0.004) return vec4(0.);
  float t = 6500. / rd.y;
  vec2 p = rd.xz * t;
  vec2 q = vec2(p.x * .00008 + p.y * .00003, p.y * .00042 - p.x * .00006);      // long streaks across the wind
  float d = cF(q + cF(q * 1.3 + 7.) * 1.1);
  float big = smoothstep(.3, .7, cN(p * .000018 + 4.));
  float cover = smoothstep(.56, .82, d) * big;
  cover *= smoothstep(.004, .08, rd.y) * (1. - smoothstep(.35, .9, rd.y) * .5);
  float mu = dot(rd, sd);
  vec3 lit = sunC * (1.2 + 7. * pow(max(mu, 0.), 18.) + 2. * pow(max(mu, 0.), 3.));
  vec3 base = vec3(.3, .25, .3) * (.6 + .4 * rd.y);
  return vec4(mix(base, lit, .5 + .5 * smoothstep(.6, .9, d)), cover * .7);
}`;

const SKY_FRAG = (sd, sunC) => `
uniform float uGround;
varying vec3 vDir;
const vec3 SD = ${v3([sd.x, sd.y, sd.z])};
const vec3 SUNC = ${v3([sunC.r, sunC.g, sunC.b])};
${ATMO_GLSL}
${CLOUDS}
vec3 skyAt(vec3 rd) {
  vec3 ro = vec3(0., AT_RE + 2., 0.), T;
  vec3 r = normalize(vec3(rd.x, max(rd.y, .0015), rd.z));
  vec3 c = atMarch(ro, r, atRayExit(ro, r, AT_RA), SD, T);
  vec4 cl = clouds(r, SD, SUNC * 6.);
  c = mix(c, cl.rgb * (.25 + .75 * T), cl.a * (.35 + .65 * T.g));
  return c;
}
void main() {
  vec3 rd = normalize(vDir);
  vec3 c = skyAt(rd);
  if (rd.y < 0.) {
    // the background below the horizon is only ever seen past the sea's far edge: the horizon's own colour
    if (uGround > .5) {
      // the coast as the truck sees it from the road: the sea toward +z reflects the sky, hills inland catch the sun,
      // the road below is dark asphalt
      vec3 m = skyAt(vec3(rd.x, -rd.y, rd.z));
      float fr = .02 + .98 * pow(1. - abs(rd.y), 5.);
      vec3 sea = m * fr + vec3(.004, .018, .03) * 2.;
      vec3 hill = vec3(.36, .27, .15) * (SUNC * 1.6 + c * .6) * .5;
      vec3 land = mix(sea, hill, smoothstep(.15, -.25, rd.z));
      vec3 road = vec3(.05) * (SUNC * 2.2 * SD.y * 4. + c * .4);
      c = mix(land, road, smoothstep(-.25, -.7, rd.y));
      c = mix(c, skyAt(vec3(rd.x, .0015, rd.z)) * .9, exp(rd.y * 40.));
    }
  }
  gl_FragColor = vec4(c, 1.);
}`;

// Bakes the sky (and the environment version with the coast below) into cubes once.
export function bakeSky(renderer, sd, { size = 256, envSize = 128 } = {}) {
  const sunC = sunColor(sd);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uGround: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: SKY_FRAG(sd, sunC), side: THREE.BackSide, depthWrite: false, depthTest: false,
  });
  const scene = new THREE.Scene().add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), mat));
  const cube = (n) => new THREE.WebGLCubeRenderTarget(n, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const sky = cube(size), env = cube(envSize);
  const cam = new THREE.CubeCamera(0.1, 100, sky);
  cam.update(renderer, scene);
  mat.uniforms.uGround.value = 1;
  cam.renderTarget = env;
  cam.update(renderer, scene);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromCubemap(env.texture).texture;
  pmrem.dispose();
  env.dispose();
  mat.dispose();
  return { sky: sky.texture, environment, sunColor: sunC };
}

// The visible sky: the baked cube plus the sun's disc (too small for the cube's texels), drawn behind everything.
export function skyDome(skyTex, sd, sunC) {
  const m = new THREE.ShaderMaterial({
    uniforms: { uSky: { value: skyTex } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }',
    fragmentShader: `uniform samplerCube uSky; varying vec3 vDir;
      const vec3 SD = ${v3([sd.x, sd.y, sd.z])}, SUNC = ${v3([sunC.r, sunC.g, sunC.b])};
      void main() {
        vec3 rd = normalize(vDir);
        vec3 c = textureLod(uSky, rd, 0.).rgb;
        float mu = dot(rd, SD);
        c += SUNC * (3000. * smoothstep(.99996, .99999, mu) + 1.2 * pow(max(mu, 0.), 900.));
        gl_FragColor = vec4(c, 1.);
      }`,
    side: THREE.BackSide, depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), m);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  // centred on the camera this frame (the world matrix too: it is read right after this hook, so a cut does not lag a frame)
  dome.onBeforeRender = (r, s, cam) => { dome.position.copy(cam.position); dome.updateMatrixWorld(); };
  return dome;
}
