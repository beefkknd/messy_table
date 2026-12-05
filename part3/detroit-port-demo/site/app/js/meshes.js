// Flat geometry builders in the site frame: ribbons along polylines and filled polygons, merged per material.
import * as THREE from 'three';

export class FlatBuilder {
  constructor() {
    this.pos = [];
    this.idx = [];
    this.tri = []; // owner id per triangle, for picking
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  ribbon(points, width, { offset = 0, y = 0, owner = null } = {}) {
    if (points.length < 2) return;
    const base = this.vertexCount;
    const n = points.length;
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      let miter = 1;
      if (i > 0 && i < n - 1) {
        const ux = points[i][0] - a[0], uy = points[i][1] - a[1];
        const ul = Math.hypot(ux, uy) || 1;
        const cos = (ux * tx + uy * ty) / ul;
        miter = Math.min(2.5, 1 / Math.max(0.4, cos));
      }
      const nx = -ty, ny = tx;
      const [px, py] = points[i];
      for (const side of [-1, 1]) {
        const d = (offset + (side * width) / 2) * miter;
        this.pos.push(px + nx * d, y, -(py + ny * d));
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const k = base + i * 2;
      this.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      this.tri.push(owner, owner);
    }
  }

  dashes(points, width, dash, gap, opts = {}) {
    let carry = 0, on = true, run = [];
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, y0] = points[i], [x1, y1] = points[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      let t = 0;
      while (t < len) {
        const left = (on ? dash : gap) - carry;
        const step = Math.min(left, len - t);
        const p0 = [x0 + ((x1 - x0) * t) / len, y0 + ((y1 - y0) * t) / len];
        t += step;
        carry += step;
        const p1 = [x0 + ((x1 - x0) * t) / len, y0 + ((y1 - y0) * t) / len];
        if (on) {
          if (!run.length) run.push(p0);
          run.push(p1);
        }
        if (carry >= (on ? dash : gap) - 1e-6) {
          if (on && run.length > 1) this.ribbon(run, width, opts);
          run = [];
          on = !on;
          carry = 0;
        }
      }
    }
    if (on && run.length > 1) this.ribbon(run, width, opts);
  }

  polygon(outline, { y = 0, owner = null } = {}) {
    const contour = outline.map((p) => new THREE.Vector2(p[0], p[1]));
    if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const base = this.vertexCount;
    for (const p of contour) this.pos.push(p.x, y, -p.y);
    for (const f of faces) {
      this.idx.push(base + f[0], base + f[1], base + f[2]);
      this.tri.push(owner);
    }
  }

  // Ground layers draw before everything else, in renderOrder, without depth test, so flat paint never fights
  // the road or vehicles for depth. uv is world-planar (metres / uvScale) for tiled grain textures.
  build(material, { renderOrder = 1, receiveShadow = true, uvScale = 6 } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    const uv = new Float32Array((this.pos.length / 3) * 2);
    for (let i = 0, j = 0; i < this.pos.length; i += 3, j += 2) {
      uv[j] = this.pos[i] / uvScale;
      uv[j + 1] = -this.pos[i + 2] / uvScale;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(this.idx);
    const normals = new Float32Array(this.pos.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    const mesh = new THREE.Mesh(g, material);
    mesh.renderOrder = material.depthTest === false ? renderOrder - 100 : renderOrder;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.triOwner = this.tri;
    return mesh;
  }
}

export function flatMaterial(color, layer, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, depthWrite: false, depthTest: false, ...extra });
}
