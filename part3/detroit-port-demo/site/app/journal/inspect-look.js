// How the inspection truck looks: a studio light (key, fill, sky), a room environment for reflections, soft creased
// normals so curved panels shade smoothly, materials dressed by name (clear-coat paint, chrome, rubber, glass), a soft
// contact shadow under the vehicle, and a see-through body that reads as glass: clear where it faces you, brighter at
// its edges. Keyed off material and node names, so a re-exported model with the same names keeps the look.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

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

// Glass for the see-through body: alpha rises toward grazing angles (a Fresnel look), so the body is a clear volume
// with bright edges instead of a wire cage.
export function ghostMaterial(colour, edge) {
  const m = new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.08, metalness: 0, transparent: true, opacity: 1, depthWrite: false,
    side: THREE.DoubleSide, envMapIntensity: 1.4, emissive: edge, emissiveIntensity: 0.05 });
  m.onBeforeCompile = (sh) => {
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

export function dressTruck({ scene, renderer, truck, lights }) {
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

  const dressed = new Map();
  for (const n of truck.nodes.values()) {
    for (const o of n.meshes) {
      if (o.geometry.attributes.normal) o.geometry = toCreasedNormals(o.geometry, CREASE);
      const name = o.material.name, d = DRESS[name];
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

  // soft contact shadows: one under the tractor, one under the trailer (they do not move in the sequence)
  const patch = new THREE.MeshBasicMaterial({ map: softPatch(), transparent: true, depthWrite: false, toneMapped: false });
  for (const [x, len, w] of [[0.4, 9.5, 3.6], [-10.2, 17.5, 3.8]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w).rotateX(-Math.PI / 2), patch);
    m.position.set(x, 0.012, 0);
    m.renderOrder = -1;
    scene.add(m);
  }

  // the slow cyan scan plane that passes along the closed, see-through truck (as before)
  const scanMat = new THREE.MeshBasicMaterial({ color: '#8fd9f6', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 3.2).rotateY(Math.PI / 2), scanMat);
  scan.add(new THREE.LineSegments(new THREE.EdgesGeometry(scan.geometry), new THREE.LineBasicMaterial({ color: '#2ab4e2', transparent: true, opacity: 0.6 })));
  scan.visible = false;
  scene.add(scan);
  let u = 0;
  const ease = (k) => k * k * (3 - 2 * k);
  return {
    tick(dt, state, xrayOn) {
      scan.visible = state.ghost && state.T === 0 && state.open === 0 && !xrayOn;
      if (!scan.visible) return;
      u = (u + dt / 4.2) % 1;
      scan.position.set(-17.6 + 16 * ease(u), 2.7, 0);
      scanMat.opacity = 0.22 * Math.sin(Math.PI * u);
    },
  };
}
