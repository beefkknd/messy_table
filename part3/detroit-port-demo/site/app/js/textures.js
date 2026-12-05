// Small canvas-made textures: quiet asphalt and concrete grain, soft shadows, and text panels for signs.
import * as THREE from 'three';
import { rand } from './geo.js';

const FONT = '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function tiled(c, anisotropy = 8) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

// Grey-scale grain around white, so a material's colour sets the tone and the map only adds texture.
export function grainTexture({ seed = 1, amount = 0.07, joints = 0 } = {}) {
  const [c, g] = canvas(256, 256);
  const img = g.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const n = rand(seed * 99991 + i) - 0.5;
    const speck = rand(seed * 7 + i * 3) > 0.985 ? -0.12 : 0;
    const v = Math.round(255 * Math.min(1, 1 - amount + n * amount * 2 + speck));
    img.data.set([v, v, v, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  if (joints) {
    g.strokeStyle = 'rgba(0,0,0,0.16)';
    g.lineWidth = joints;
    g.strokeRect(0, 0, 256, 256);
  }
  return tiled(c);
}

// A soft-edged dark rectangle for contact shadows under vehicles.
export function softRectTexture() {
  const [c, g] = canvas(64, 64);
  const img = g.createImageData(64, 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const dx = Math.max(0, Math.abs(x - 31.5) - 18) / 14, dy = Math.max(0, Math.abs(y - 31.5) - 18) / 14;
      const a = Math.max(0, 1 - Math.hypot(dx, dy));
      img.data.set([0, 0, 0, Math.round(255 * a * a)], (y * 64 + x) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

// A sign face: background, optional border, lines of text, optional arrow, at px per metre.
export function signTexture({ width, height, lines, bg = '#1e2f5e', fg = '#ffffff', border = '#e3a72b', arrow = null, pxPerM = 90, shield = null }) {
  const W = Math.round(width * pxPerM), H = Math.round(height * pxPerM);
  const [c, g] = canvas(W, H);
  const r = H * 0.06;
  g.fillStyle = border || bg;
  g.beginPath();
  g.roundRect(0, 0, W, H, r);
  g.fill();
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(H * 0.04, H * 0.04, W - H * 0.08, H - H * 0.08, r * 0.7);
  g.fill();
  g.strokeStyle = fg;
  g.lineWidth = H * 0.018;
  g.beginPath();
  g.roundRect(H * 0.08, H * 0.08, W - H * 0.16, H - H * 0.16, r * 0.5);
  g.stroke();
  let left = H * 0.18;
  if (shield) {
    drawShield(g, left, H * 0.17, H * 0.62, shield);
    left += H * 0.75;
  }
  const right = arrow != null ? W - H * 0.95 : W - H * 0.18;
  g.fillStyle = fg;
  g.textBaseline = 'middle';
  g.textAlign = shield || arrow ? 'left' : 'center';
  const x = shield || arrow ? left : W / 2;
  const n = lines.length;
  lines.forEach((t, i) => {
    const size = H * (n === 1 ? 0.46 : i === 0 ? 0.36 : 0.24);
    g.font = `700 ${size}px ${FONT}`;
    let s = size;
    while (g.measureText(t).width > right - left && s > 8) {
      s *= 0.94;
      g.font = `700 ${s}px ${FONT}`;
    }
    const y = n === 1 ? H / 2 : H * (0.36 + (i * 0.36) / Math.max(1, n - 1));
    g.fillText(t, x, y);
  });
  if (arrow != null) drawArrow(g, W - H * 0.45, H / 2, H * 0.3, arrow, fg);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// An interstate-style route marker: a plain shield outline with the number, our own drawing.
function drawShield(g, x, y, s, number) {
  g.save();
  g.translate(x, y);
  const path = () => {
    g.beginPath();
    g.moveTo(0, s * 0.12);
    g.quadraticCurveTo(s * 0.25, 0, s * 0.5, s * 0.08);
    g.quadraticCurveTo(s * 0.75, 0, s, s * 0.12);
    g.quadraticCurveTo(s * 1.02, s * 0.75, s * 0.5, s * 1.02);
    g.quadraticCurveTo(-s * 0.02, s * 0.75, 0, s * 0.12);
    g.closePath();
  };
  path();
  g.fillStyle = '#ffffff';
  g.fill();
  g.save();
  path();
  g.clip();
  g.fillStyle = '#1e2f5e';
  g.fillRect(0, s * 0.3, s, s);
  g.fillStyle = '#137fb0';
  g.fillRect(0, 0, s, s * 0.27);
  g.restore();
  g.fillStyle = '#ffffff';
  g.font = `700 ${s * 0.5}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(number, s * 0.5, s * 0.64);
  g.restore();
}

function drawArrow(g, x, y, s, deg, colour) {
  g.save();
  g.translate(x, y);
  g.rotate((-deg * Math.PI) / 180);
  g.fillStyle = colour;
  g.beginPath();
  g.moveTo(0, -s);
  g.lineTo(s * 0.7, -s * 0.2);
  g.lineTo(s * 0.22, -s * 0.2);
  g.lineTo(s * 0.22, s);
  g.lineTo(-s * 0.22, s);
  g.lineTo(-s * 0.22, -s * 0.2);
  g.lineTo(-s * 0.7, -s * 0.2);
  g.closePath();
  g.fill();
  g.restore();
}

// White painted text on the ground (lane numbers, road names), transparent elsewhere.
export function paintTexture(text, { px = 128, colour = '#ffffff', weight = 800 } = {}) {
  const [m] = canvas(8, 8);
  const mg = m.getContext('2d');
  mg.font = `${weight} ${px}px ${FONT}`;
  const w = Math.ceil(mg.measureText(text).width + px * 0.3);
  const [c, g] = canvas(w, Math.round(px * 1.2));
  g.font = `${weight} ${px}px ${FONT}`;
  g.fillStyle = colour;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, px * 0.62);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return { texture: t, aspect: w / (px * 1.2) };
}
