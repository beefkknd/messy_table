// Dusk lighting: real lights for the nearest masts and each canopy row (kept to a fixed budget), plus soft
// additive light pools on the ground under every lamp so distant lamps still read.
import * as THREE from 'three';

const MAX_SPOTS = 14;

function poolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const POOL_TEXTURE = poolTexture();

export function poolMaterial(color) {
  return new THREE.MeshBasicMaterial({ map: POOL_TEXTURE, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
}

export function createLights(scene, plaza) {
  const centre = new THREE.Vector2(...(plaza.rows[0]?.centre || [0, 0]));
  const masts = [...plaza.poles].sort((a, b) => centre.distanceTo(new THREE.Vector2(a.x, a.y)) - centre.distanceTo(new THREE.Vector2(b.x, b.y)));
  const spots = masts.slice(0, MAX_SPOTS).map((p) => {
    const s = new THREE.SpotLight('#fff1dc', 0, 80, 1.0, 0.75, 2);
    s.position.set(p.x, (p.height_m || 12) - 0.3, -p.y);
    s.target.position.set(p.x, 0, -p.y);
    scene.add(s, s.target);
    return s;
  });
  const rects = plaza.rows.map((row) => {
    const r = new THREE.RectAreaLight('#f4f7ff', 0, row.L, 6);
    r.position.set(row.centre[0], 5.35, -row.centre[1]);
    r.rotation.set(-Math.PI / 2, row.uDeg * (Math.PI / 180), 0, 'YXZ');
    scene.add(r);
    return r;
  });
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mastPools = new THREE.InstancedMesh(geo, poolMaterial('#fff3dc'), Math.max(1, masts.length));
  const m = new THREE.Matrix4();
  masts.forEach((p, i) => mastPools.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0.05, -p.y), new THREE.Quaternion(), new THREE.Vector3(34, 1, 34))));
  mastPools.count = masts.length;
  mastPools.renderOrder = 20;
  scene.add(mastPools);
  const rowPools = plaza.rows.map((row) => {
    const mesh = new THREE.Mesh(geo, poolMaterial('#eef3ff'));
    mesh.position.set(row.centre[0], 0.06, -row.centre[1]);
    mesh.rotation.y = row.uDeg * (Math.PI / 180);
    mesh.scale.set(row.L * 1.25, 1, 22);
    mesh.renderOrder = 20;
    scene.add(mesh);
    return mesh;
  });
  return {
    setLevel(level) {
      for (const s of spots) s.intensity = 260 * level;
      for (const r of rects) r.intensity = 1.6 * level;
      mastPools.material.opacity = 0.1 * level;
      mastPools.visible = level > 0.01;
      for (const p of rowPools) {
        p.material.opacity = 0.12 * level;
        p.visible = level > 0.01;
      }
    },
  };
}
