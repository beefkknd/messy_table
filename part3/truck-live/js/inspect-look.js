// How the inspection truck looks. Two looks on one build: "service" (default) is a truck in work, lit by a daylight
// studio built in code, with baked occlusion and weathering (look-env.js, look-ao.js, look-wear.js); ?look=studio is the
// earlier clean studio look: a room environment, two blurred contact patches, ACES. Both share soft creased normals,
// materials dressed by name (clear-coat paint, chrome, rubber, glass) and a see-through body that reads as glass:
// clear where it faces you, brighter at its edges. Keyed off material and node names, so a re-exported model with the
// same names keeps the look.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { studioEnvironment } from './look-env.js';
import { bakeAoVolumes, groundShade } from './look-ao.js';
import { bakeNoise, storeRest, insideOf, weather, KIND_OF, PART } from './look-wear.js';
import { ease, POLISHED } from './inspect-data.js';

export const LOOK = 'service';
const ACES_HERE = 'gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb);'; // one material keeps the studio tone map

const CREASE = THREE.MathUtils.degToRad(34); // faces meeting at less than this shade as one smooth surface

// material name -> what to set (MeshStandard/Physical properties); colours stay as the model has them
const DRESS = {
  paint: { physical: true, roughness: 0.32, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.75 },
  'trailer-paint': { physical: true, roughness: 0.42, metalness: 0.08, clearcoat: 0.55, clearcoatRoughness: 0.12, envMapIntensity: 0.9 },
  'veh-chrome': { roughness: 0.1, metalness: 1, envMapIntensity: 1.4 },
  'veh-wheels': { roughness: 0.32, metalness: 0.85, envMapIntensity: 1.1 },
  'veh-trim': { roughness: 0.35, metalness: 0.7 },
  'veh-tires': { roughness: 0.93, metalness: 0, envMapIntensity: 0.4 },
  'veh-windows': { roughness: 0.04, metalness: 0.1, envMapIntensity: 1.6 },
  'veh-body-black': { roughness: 0.6, metalness: 0.1, envMapIntensity: 0.6 },
  'cargo-drum': { roughness: 0.3, metalness: 0.6 },
  'cargo-pipe': { roughness: 0.3, metalness: 0.85 },
};

// the service look keeps the dress and brightens bare metal: polished chrome is near-white, its look comes from the
// reflection, and the wear masks add the dull patches (as on the rover)
const SERVICE_DRESS = { ...DRESS,
  'veh-chrome': { ...DRESS['veh-chrome'], color: new THREE.Color(0.93, 0.93, 0.94), roughness: 0.07 },
  'veh-wheels': { ...DRESS['veh-wheels'], color: new THREE.Color(0.7, 0.7, 0.71) },
  'veh-windows': { ...DRESS['veh-windows'], envMapIntensity: 1.2 },
  // both sides drawn (the model is double-sided; the new physical material was not), so a panel's hidden side shows as a
  // dark liner instead of the floor and backdrop through the hood, fenders and panel gaps
  paint: { ...DRESS.paint, side: THREE.DoubleSide },
  // lamps: a polished reflector bowl behind the lens, lit a little (they will count at dusk); amber markers, red tails
  'veh-headlights': { roughness: 0.12, metalness: 1, color: new THREE.Color(0.95, 0.95, 0.93), emissive: new THREE.Color('#fff1d6'), emissiveIntensity: 0.8 },
  'veh-marker-lights': { roughness: 0.25, emissive: new THREE.Color('#ff9a1f'), emissiveIntensity: 0.6 },
  'veh-rear-lights': { roughness: 0.25, emissive: new THREE.Color('#ff2a1a'), emissiveIntensity: 0.35 },
  'veh-lens': { roughness: 0.03, envMapIntensity: 1.3 },
  // white painted panels, satin: a glossy coat made the box read as brushed silver, and at grazing angles (the front face
  // seen from the side) it mirrored the dark horizon as a stain
  'trailer-paint': { physical: true, roughness: 0.5, metalness: 0, clearcoat: 0.15, clearcoatRoughness: 0.3, envMapIntensity: 0.55, side: THREE.DoubleSide },
};

// A dark backing behind the grille slats, riding with the hood: a closed truck shows radiator darkness through its grille,
// not the floor.
function grilleBacking(truck) {
  const hood = truck.nodes.get('tractor_hood');
  const slats = hood?.meshes.filter((o) => o.material.name === 'veh-grille');
  if (!slats?.length) return;
  const b = new THREE.Box3();
  for (const o of slats) b.expandByObject(o);
  const size = b.getSize(new THREE.Vector3());
  const back = new THREE.Mesh(new THREE.PlaneGeometry(size.z - 0.02, size.y - 0.02).rotateY(Math.PI / 2),
    new THREE.MeshStandardMaterial({ name: 'grille-backing', color: 0x050506, roughness: 0.85, side: THREE.DoubleSide }));
  back.position.set(b.min.x + 0.012, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
  hood.node.attach(back);
  hood.meshes.push(back); // one of the hood's parts from here on: shadows, picking, the X-ray burn and twin
}

// Glass for the see-through body: alpha rises toward grazing angles (a Fresnel look), so the body is a clear volume
// with bright edges instead of a wire cage.
export function ghostMaterial(colour, edge) {
  const m = new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.08, metalness: 0, transparent: true, opacity: 1, depthWrite: false,
    side: THREE.DoubleSide, envMapIntensity: 1.4, emissive: edge, emissiveIntensity: 0.05 });
  m.onBeforeCompile = (sh) => {
    // the service look tone-maps with Neutral, which leaves the glass's tint (and the cargo seen through it) too blue;
    // the glass keeps the studio look's ACES read
    if (LOOK === 'service') sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', ACES_HERE);
    sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
      float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);
      gl_FragColor.a = mix(0.17, 0.72, fres);
      gl_FragColor.rgb += ${new THREE.Color(edge).toArray().map((c) => c.toFixed(3)).join(', ').replace(/^(.*)$/, 'vec3($1)')} * fres * 0.3;`);
  };
  m.customProgramCacheKey = () => `ghost-${colour}`;
  return m;
}

function softPatch() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(0.55, 'rgba(0,0,0,0.25)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// crease: recompute normals at CREASE (the original model); the polished model brings its own weighted normals
function dressMaterials(truck, table, crease = true) {
  const dressed = new Map();
  for (const n of truck.nodes.values()) {
    for (const o of n.meshes) {
      if (crease && o.geometry.attributes.normal) o.geometry = toCreasedNormals(o.geometry, CREASE);
      const name = o.material.name, d = table[name];
      if (!d) continue;
      if (!dressed.has(o.material)) {
        const { physical, ...props } = d;
        const m = physical && !o.material.isMeshPhysicalMaterial ? new THREE.MeshPhysicalMaterial({ name, color: o.material.color }) : o.material;
        Object.assign(m, props);
        m.needsUpdate = true;
        dressed.set(o.material, m);
      }
      o.material = dressed.get(o.material);
    }
  }
}

export function dressTruck(args) {
  return { ...(LOOK === 'studio' ? dressStudio(args) : dressService(args)), ...scanPlane(args.scene) };
}

function dressStudio({ scene, renderer, truck, lights }) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  renderer.toneMappingExposure = 1.05;
  const { hemi, sun } = lights;
  hemi.intensity = 0.55;
  sun.intensity = 2.6;
  sun.shadow.radius = 6;
  sun.shadow.blurSamples = 16;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  const fill = new THREE.DirectionalLight('#dfe8ff', 0.7);
  fill.position.set(-20, 9, -16);
  scene.add(fill);
  dressMaterials(truck, DRESS);

  // soft contact shadows: one under the tractor, one under the trailer (they do not move in the sequence)
  const patch = new THREE.MeshBasicMaterial({ map: softPatch(), transparent: true, depthWrite: false, toneMapped: false });
  for (const [x, len, w] of [[0.4, 9.5, 3.6], [-10.2, 17.5, 3.8]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w).rotateX(-Math.PI / 2), patch);
    m.position.set(x, 0.012, 0);
    m.renderOrder = -1;
    scene.add(m);
  }
  return { keep: (m) => m };
}

// Nodes that never move in the unpack occlude in the baked volume; the shell (and anything the shell lift moves) only
// in the "closed" one.
function occluders(truck) {
  const moved = new Set(truck.steps.flatMap((s) => s.moves.map((m) => m.node)));
  const still = [...truck.nodes.values()].filter((n) => !moved.has(n.name));
  const meshes = (list) => list.flatMap((n) => n.meshes);
  return [meshes(still), meshes(still.filter((n) => !n.shell && !n.lift))];
}

function boxOf(nodes) {
  const b = new THREE.Box3();
  for (const n of nodes) b.expandByObject(n.node);
  return b;
}

function dressService({ scene, renderer, truck, lights }) {
  const t0 = performance.now();
  renderer.toneMapping = THREE.NeutralToneMapping; // Khronos PBR Neutral: white stays white, the blue keeps its hue (ACES greyed and shifted them)
  renderer.toneMappingExposure = 1.0;
  scene.environment = studioEnvironment(renderer, { sun: lights.sun.position });
  const { hemi, sun } = lights;
  hemi.intensity = 0.5;
  sun.intensity = 2.5;
  sun.shadow.radius = 5;
  sun.shadow.blurSamples = 16;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  const fill = new THREE.DirectionalLight('#dfe8ff', 0.6);
  fill.position.set(-20, 9, -16);
  scene.add(fill);
  dressMaterials(truck, SERVICE_DRESS, !POLISHED);
  grilleBacking(truck);

  // masks once, at the parked pose: rest positions, the occlusion volumes, the noise
  const trailer = boxOf(['trailer_roof', 'trailer_wall_left', 'trailer_wall_right', 'trailer_front_wall', 'trailer_door_left', 'trailer_door_right']
    .map((name) => truck.nodes.get(name)).filter(Boolean));
  // The trailer is a box: its inside faces are found by stepping in. The cab is not, so for the tractor the shader asks
  // the fine joint volume whether a face looks into the sealed cab. Parts wholly inside the cab are its interior.
  const inTrailer = insideOf(trailer), cab = boxOf([truck.nodes.get('tractor_cab')].filter(Boolean)).expandByScalar(0.01);
  const partOf = (n) => (n.group !== 'tractor' ? 0 : !n.shell && cab.containsBox(boxOf([n])) ? PART.interior : PART.tractor);
  let k = 0;
  for (const n of truck.nodes.values()) {
    const seed = (k++ * 0.618034) % 1;
    for (const o of n.meshes) storeRest(o, seed, n.group === 'trailer' ? inTrailer : undefined, partOf(n)); // the liner is in trailer_frame
  }
  const still = occluders(truck);
  const box = boxOf([...truck.nodes.values()].filter((n) => n.group !== 'cargo'));
  box.min.x -= 2.6;
  box.max.x += 2.4;
  box.min.z -= 2.0;
  box.max.z += 2.0;
  box.min.y = 0;
  box.max.y += 0.8;
  const vol = bakeAoVolumes(renderer, still, box, 0.1);
  // the joints: a fine volume (3 cm) over the tractor and the trailer's front, of the whole closed truck at rest
  const parts = [...truck.nodes.values()].filter((n) => n.group !== 'cargo');
  const near = boxOf(parts.filter((n) => n.group === 'tractor')).expandByScalar(0.15);
  near.min.x -= 2.5; // the trailer's front wall, the fifth wheel and the gap between them
  near.min.y = 0;
  const maxTex = renderer.capabilities.maxTextureSize, nearSize = near.getSize(new THREE.Vector3());
  let cell = 0.03;
  while (Math.ceil(nearSize.y / cell) * Math.ceil(nearSize.z / cell) > maxTex) cell *= 1.05;
  const fine = bakeAoVolumes(renderer, [parts.flatMap((n) => n.meshes)], near, cell, { scalar: true, map: 2048 });
  // where spray is thrown: x of the front and rear edges of the trailer's wheels and the tractor's drive wheels
  const span = (names) => boxOf(names.map((name) => truck.nodes.get(name)).filter(Boolean));
  const tw = span(['trailer_wheel_1_l', 'trailer_wheel_2_l']), dw = span(['tractor_wheel_2_l', 'tractor_wheel_3_l']);
  const shared = {
    uNoise: { value: bakeNoise(renderer) }, uAoA: { value: vol.a }, uAoB: { value: vol.b }, uAoMin: { value: vol.min }, uAoSize: { value: vol.size },
    uShell: { value: 1 }, uAoAmt: { value: 0.9 }, uWear: { value: 0.85 }, uTrMin: { value: trailer.min }, uTrMax: { value: trailer.max },
    uSpray: { value: new THREE.Vector4(tw.max.x, tw.min.x, dw.max.x, dw.min.x) },
    uFine: { value: fine.a }, uFineMin: { value: fine.min }, uFineSize: { value: fine.size }, uClosed: { value: 1 }, uAoRest: { value: 0 },
  };
  // the closed truck's joints hold until the tractor's own checks start (hood, doors, sleeper, tanks)
  const tractorFrom = truck.steps.find((st) => st.moves.some((m) => m.node.startsWith('tractor')))?.start ?? Infinity;
  const patched = new Set();
  for (const n of truck.nodes.values()) {
    for (const o of n.meshes) {
      if (patched.has(o.material)) continue;
      patched.add(o.material);
      weather(o.material, n.group === 'cargo' ? 0 : KIND_OF[o.material.name] || 0, shared,
        { fine: n.group !== 'cargo', edge: POLISHED && n.group === 'tractor' ? 0.15 : 0.8 });
    }
  }
  scene.add(groundShade(shared, box));
  // Chrome reflects the room (as in the studio look): this code-built studio is soft and pale, and a chrome bumper in it
  // read as matte silver. The outdoor stage gives chrome its sky instead.
  const roomEnv = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  for (const m of patched) if (m.name === 'veh-chrome') m.envMap = roomEnv;
  const bakeMs = performance.now() - t0;
  return {
    shared, // the uniforms every weathered material reads (the drive sets uShell, uClosed and uAoRest itself)
    roomEnv, // chrome's own reflection in the lab
    bakeMs, // load-time cost of the masks (rest positions, occlusion volumes, noise)
    // the amber finding parts are a marker, not paint: occlusion only, no wear, and the studio look's reflections and
    // ACES read, so the marker keeps its metallic shine (dusted, under Neutral and this softer studio it went flat)
    keep(copy) {
      weather(copy, 0, shared);
      copy.envMap = roomEnv;
      const own = copy.onBeforeCompile;
      copy.onBeforeCompile = (sh, r) => {
        own(sh, r);
        sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', ACES_HERE);
      };
      copy.customProgramCacheKey = () => 'weather-0-aces';
      return copy;
    },
    shade(state, xrayOn) {
      const glass = state.ghost && !xrayOn;
      shared.uShell.value = glass ? 0 : 1 - ease(state.open);
      shared.uClosed.value = glass ? 0 : (1 - ease(state.open)) * (1 - ease((state.T - tractorFrom) / 1.2));
    },
  };
}

// the slow cyan scan plane that passes along the closed, see-through truck (as before)
function scanPlane(scene) {
  const scanMat = new THREE.MeshBasicMaterial({ color: '#8fd9f6', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
  if (LOOK === 'service') {
    scanMat.onBeforeCompile = (sh) => (sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', ACES_HERE));
    scanMat.customProgramCacheKey = () => 'scan-aces';
  }
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 3.2).rotateY(Math.PI / 2), scanMat);
  scan.add(new THREE.LineSegments(new THREE.EdgesGeometry(scan.geometry), new THREE.LineBasicMaterial({ color: '#2ab4e2', transparent: true, opacity: 0.6 })));
  scan.visible = false;
  scene.add(scan);
  let u = 0;
  return {
    tick(dt, state, xrayOn) {
      this.shade?.(state, xrayOn);
      scan.visible = state.ghost && state.T === 0 && state.open === 0 && !xrayOn && state.markers !== false;
      if (!scan.visible) return;
      u = (u + dt / 4.2) % 1;
      scan.position.set(-17.6 + 16 * ease(u), 2.7, 0);
      scanMat.opacity = 0.22 * Math.sin(Math.PI * u);
    },
  };
}
