// Small roadside shapes built in code: a curve-warning sign, chevron boards, a delineator post and a timber utility
// pole. Each is one geometry with vertex colours; the instancing gives it place and size. (Trees, scrub, rocks and
// islands are Blender models: coast-models.js.)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function paint(g, fn) {
  const p = g.attributes.position, c = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const col = fn(v.fromBufferAttribute(p, i), i);
    c.set([col[0], col[1], col[2]], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function clean(g) {
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  return g.index ? g.toNonIndexed() : g;
}

function limb(x0, y0, z0, x1, y1, z1, r0, r1, col) {
  const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, 7, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate(x0, y0, z0);
  g.deleteAttribute('uv');
  return paint(g, () => col);
}

// a timber utility pole with a crossarm, 11 m
export function pole() {
  const wood = [0.13, 0.095, 0.07];
  const parts = [limb(0, -0.5, 0, 0, 11, 0, 0.16, 0.12, wood)];
  const arm = new THREE.BoxGeometry(0.12, 0.12, 2.4);
  arm.translate(0, 10.3, 0);
  arm.deleteAttribute('uv');
  parts.push(paint(arm, () => wood));
  for (const z of [-1.05, 0, 1.05]) {
    const ins = new THREE.CylinderGeometry(0.05, 0.06, 0.22, 6);
    ins.translate(0, 10.48, z);
    ins.deleteAttribute('uv');
    parts.push(paint(ins, () => [0.25, 0.28, 0.24]));
  }
  return mergeGeometries(parts.map(clean));
}

// delineator: a white post with an amber reflector
export function delineator() {
  const post = new THREE.BoxGeometry(0.09, 1.25, 0.05);
  post.translate(0, 0.55, 0);
  post.deleteAttribute('uv');
  return clean(paint(post, (q) => (q.y > 0.95 && q.y < 1.12 ? [0.9, 0.5, 0.05] : [0.75, 0.75, 0.72])));
}

// warning sign: post and back as one shape; the face (a textured diamond) separately
export function signPost() {
  const post = new THREE.BoxGeometry(0.08, 2.6, 0.08);
  post.translate(0, 1.0, 0);
  const back = new THREE.PlaneGeometry(0.9, 0.9).rotateZ(Math.PI / 4).rotateY(Math.PI);
  back.translate(0, 2.1, -0.045);
  for (const g of [post, back]) g.deleteAttribute('uv');
  return mergeGeometries([post, back].map((g) => clean(paint(g, () => [0.42, 0.43, 0.43]))));
}
export function signFace() {
  const g = new THREE.PlaneGeometry(0.9, 0.9).rotateZ(Math.PI / 4);
  g.translate(0, 2.1, -0.04);
  // uv turn with the square, so the square sign texture stands as a diamond
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  return g.toNonIndexed();
}

export function signTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  // the plane is turned 45 degrees to stand as a diamond: draw a square sign, and the arrow turned back upright
  g.fillStyle = '#111';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#f2c21a';
  g.fillRect(9, 9, 238, 238);
  g.translate(128, 128);
  g.rotate(-Math.PI / 4);
  g.strokeStyle = '#111';
  g.lineWidth = 16;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-10, 70);
  g.bezierCurveTo(-10, 10, -10, -10, 36, -46);
  g.stroke();
  g.fillStyle = '#111';
  g.beginPath();
  g.moveTo(58, -64);
  g.lineTo(12, -64);
  g.lineTo(52, -18);
  g.closePath();
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// a curve chevron board (yellow, black arrow pointing right; mirrored by the instance for a left bend) on its post
export function chevronPost() {
  const post = new THREE.BoxGeometry(0.07, 1.9, 0.07);
  post.translate(0, 0.75, 0);
  const back = new THREE.BoxGeometry(0.46, 0.6, 0.02);
  back.translate(0, 1.45, -0.03);
  for (const g of [post, back]) g.deleteAttribute('uv');
  return mergeGeometries([post, back].map((g) => clean(paint(g, () => [0.42, 0.43, 0.43]))));
}
export function chevronFace() {
  const g = new THREE.PlaneGeometry(0.46, 0.6);
  g.translate(0, 1.45, -0.018);
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  return g.toNonIndexed();
}
export function chevronTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 168;
  const g = c.getContext('2d');
  g.fillStyle = '#f2c21a';
  g.fillRect(0, 0, 128, 168);
  g.strokeStyle = '#111'; g.lineWidth = 5; g.strokeRect(4, 4, 120, 160);
  g.fillStyle = '#111';
  g.beginPath(); g.moveTo(30, 30); g.lineTo(62, 30); g.lineTo(100, 84); g.lineTo(62, 138); g.lineTo(30, 138); g.lineTo(68, 84); g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
