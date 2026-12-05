// Standing boards: DOM elements drawn through the scene camera's own perspective. A board stands at a world point,
// turns about the vertical to face the view and leans back no more than it must for its face to stay readable
// (fully, so flat, in the top-down map). Each element gets the matrix3d that maps its box onto the projected quad.
import * as THREE from 'three';

const Y = new THREE.Vector3(0, 1, 0);
const DEG = Math.PI / 180;
const tmp = new THREE.Vector3();

// Board frame shared by every board in a frame: r to the screen's right, u up the board face, both unit vectors.
export function boardFrame(camera, maxTiltDeg = 28) {
  const e = camera.matrixWorld.elements;
  // camera back (z) minus camera up (y), flattened: points from the scene toward the viewer, never degenerate
  let hx = e[8] - e[4], hz = e[10] - e[6];
  const hl = Math.hypot(hx, hz) || 1;
  hx /= hl;
  hz /= hl;
  const pitch = Math.asin(Math.min(1, Math.max(-1, e[9]))); // camera back's height: 90 degrees looking straight down
  const lean = Math.max(0, pitch - maxTiltDeg * DEG);
  const c = Math.cos(lean), s = Math.sin(lean);
  return { r: new THREE.Vector3(hz, 0, -hx), u: new THREE.Vector3(-hx * s, c, -hz * s), h: new THREE.Vector3(hx, 0, hz), lean };
}

// Project a world point to stage pixels. Returns null behind the camera.
export function toScreen(p, camera, W, H, out = {}) {
  tmp.copy(p).applyMatrix4(camera.matrixWorldInverse);
  if (tmp.z > -camera.near * 0.5) return null;
  tmp.applyMatrix4(camera.projectionMatrix);
  out.x = ((tmp.x + 1) / 2) * W;
  out.y = ((1 - tmp.y) / 2) * H;
  return out;
}

// The quad of a board whose bottom centre sits at `base`, w by h metres, in the given frame. Null if any corner is
// behind the camera.
export function boardQuad(base, w, h, frame, camera, W, H) {
  const { r, u } = frame;
  const pts = [];
  for (const [a, b] of [[-0.5, 1], [0.5, 1], [0.5, 0], [-0.5, 0]]) {
    const p = new THREE.Vector3().copy(base).addScaledVector(r, a * w).addScaledVector(u, b * h);
    const s = toScreen(p, camera, W, H);
    if (!s) return null;
    pts.push(s);
  }
  return pts; // top-left, top-right, bottom-right, bottom-left
}

// matrix3d mapping an element box (0,0)-(w,h) onto the quad (tl, tr, br, bl); transform-origin must be 0 0.
export function quadMatrix(w, h, [p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-9) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / det, k = (dx1 * dy3 - dx3 * dy1) / det;
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + k * p3.x, c = p0.x;
  const d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + k * p3.y, f = p0.y;
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, c, f, 0, 1];
  if (m.some((x) => !Number.isFinite(x))) return null;
  return `matrix3d(${m.map((x) => +x.toFixed(6)).join(',')})`;
}

// Width in pixels of the projected quad's bottom edge (a board's apparent size).
export const quadWidth = (q) => Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y);

export function quadBox(q) {
  const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

// Pixels per metre at a world point for this camera (vertical focal length over depth).
export function pxPerMetre(p, camera, H) {
  tmp.copy(p).applyMatrix4(camera.matrixWorldInverse);
  const f = H / 2 / Math.tan((camera.fov * DEG) / 2);
  return -tmp.z > 1e-3 ? f / -tmp.z : 0;
}

// A small upright label (tags, camera plates) as a board at `p`: perspective sized within [min, max] of its layout
// size, `ref` the distance at which it shows at scale 1. `ax`, `ay` place the anchor within the element (0..1).
const sizes = new WeakMap();
export function placeLabel(el, p, frame, camera, W, H, { ref, min = 0.7, max = 1.15, ax = 0.5, ay = 1, dx = 0, dy = 0 }) {
  let sz = sizes.get(el);
  if (!sz) {
    sz = { w: el.offsetWidth, h: el.offsetHeight };
    if (!sz.w || !sz.h) return false;
    sizes.set(el, sz);
  }
  const { w, h } = sz;
  const k = pxPerMetre(p, camera, H);
  if (!k) return false;
  const dist = camera.position.distanceTo(p);
  const want = Math.min(max, Math.max(min, ref && dist > 0 ? ref / dist : 1));
  const m = want / k; // metres per layout pixel at this point
  const base = new THREE.Vector3().copy(p).addScaledVector(frame.r, ((0.5 - ax) * w + dx) * m).addScaledVector(frame.u, -((1 - ay) * h + dy) * m);
  const q = boardQuad(base, w * m, h * m, frame, camera, W, H);
  const mat = q && quadMatrix(w, h, q);
  if (!mat) return false;
  el.style.transform = mat;
  return true;
}

export { Y };
