// The US-Canada boundary in the river (site.meta.border): a quiet dash-dot line on the water, unlike the port's dotted
// outline, with the two country names lying along it on their own sides. Unlit; the names are tinted dark by day and
// light by night (setDark);
// being on the ground, the 2D map (the same scene from above) shows it too.
import * as THREE from 'three';
import { FlatBuilder } from './meshes.js';

const COLOUR = '#8a6bb0';
const PATTERN = [[46, true], [14, false], [7, true], [14, false]]; // metres: dash, gap, dot, gap
const LABEL_OFFSET = 70; // metres from the line to each name
const NAME_DAY = new THREE.Color('#4e3a74'), NAME_NIGHT = new THREE.Color('#e4daf4');

// Cut a polyline into the on-pieces of a repeating pattern.
function patterned(points, pattern) {
  const runs = [];
  let k = 0, left = pattern[0][0], run = pattern[0][1] ? [points[0]] : null;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i], [x1, y1] = points[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    let t = 0;
    while (t < len) {
      const step = Math.min(left, len - t);
      t += step;
      left -= step;
      const p = [x0 + ((x1 - x0) * t) / len, y0 + ((y1 - y0) * t) / len];
      if (run) run.push(p);
      if (left <= 1e-6) {
        if (run && run.length > 1) runs.push(run);
        k = (k + 1) % pattern.length;
        left = pattern[k][0];
        run = pattern[k][1] ? [p] : null;
      }
    }
  }
  if (run && run.length > 1) runs.push(run);
  return runs;
}

function nameTexture(text) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = '600 64px "IBM Plex Sans", sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width + text.length * 22 + 40);
  c.width = w;
  c.height = 110;
  g.font = font;
  g.letterSpacing = '22px';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 10;
  g.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  g.strokeText(text, w / 2 + 11, 56);
  g.fillStyle = '#ffffff';
  g.fillText(text, w / 2 + 11, 56);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: w / c.height };
}

// A name lying flat on the water at (x, y), reading along `angle` (radians, site frame), `h` metres tall.
function groundName(text, x, y, angle, h) {
  const { tex, aspect } = nameTexture(text);
  const mat = new THREE.MeshBasicMaterial({ map: tex, color: NAME_DAY, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, opacity: 0.9 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(h * aspect, h), mat);
  mesh.rotation.set(-Math.PI / 2, 0, angle, 'XYZ');
  mesh.position.set(x, 0.15, -y);
  mesh.renderOrder = 12;
  return mesh;
}

export function buildBorder(scene, site, { anchor = [0, 0] } = {}) {
  const pts = site.meta.border?.points;
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const group = new THREE.Group();
  const b = new FlatBuilder();
  for (const run of patterned(pts, PATTERN)) b.ribbon(run, 5, { y: 0.12 });
  const mat = new THREE.MeshBasicMaterial({ color: COLOUR, depthTest: false, depthWrite: false, toneMapped: false, transparent: true, opacity: 0.9 });
  group.add(b.build(mat, { renderOrder: 11, receiveShadow: false }));

  // names at the point of the line nearest the port, on either side; Canada is the side away from the port (Windsor)
  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
    const t = Math.min(1, Math.max(0, ((anchor[0] - x0) * dx + (anchor[1] - y0) * dy) / L2));
    const p = [x0 + dx * t, y0 + dy * t], d = Math.hypot(p[0] - anchor[0], p[1] - anchor[1]);
    if (!best || d < best.d) best = { d, p, dx, dy };
  }
  const len = Math.hypot(best.dx, best.dy);
  let ux = best.dx / len, uy = best.dy / len;
  if (ux < 0) [ux, uy] = [-ux, -uy]; // read left to right on a north-up map
  let nx = -uy, ny = ux; // left of the reading direction
  if ((anchor[0] - best.p[0]) * nx + (anchor[1] - best.p[1]) * ny < 0) [nx, ny] = [-nx, -ny]; // n points to the port side
  const ang = Math.atan2(uy, ux);
  group.add(groundName('UNITED STATES', best.p[0] + nx * LABEL_OFFSET, best.p[1] + ny * LABEL_OFFSET, ang, 30));
  group.add(groundName('CANADA', best.p[0] - nx * LABEL_OFFSET, best.p[1] - ny * LABEL_OFFSET, ang, 30));
  scene.add(group);
  const names = group.children.slice(1).map((m) => m.material);
  return {
    group,
    setDark(d) {
      for (const m of names) m.color.copy(NAME_DAY).lerp(NAME_NIGHT, d);
    },
  };
}
