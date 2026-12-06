// Pieces shared by the plaza and the traced junctions: the lane asphalt colours and a raised kerb along lines.
import * as THREE from 'three';

export const ASPHALT = { passenger: '#8f9297', commercial: '#8b8984' };

// A raised kerb along a line: top face and the face toward the road.
export function kerbGeometry(lines, width = 0.3, height = 0.16) {
  const pos = [], idx = [];
  for (const pts of lines) {
    const n = pts.length;
    if (n < 2) continue;
    for (let i = 0; i < n; i++) {
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)];
      const h = Math.atan2(q[1] - p[1], q[0] - p[0]);
      const nx = -Math.sin(h) * width / 2, ny = Math.cos(h) * width / 2;
      const [x, y] = pts[i];
      pos.push(x + nx, height, -(y + ny), x - nx, height, -(y - ny), x - nx, 0, -(y - ny), x + nx, 0, -(y + ny));
    }
    const base = pos.length / 3 - n * 4;
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 4, b = a + 4;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
      idx.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
      idx.push(a + 3, b + 3, a, a, b + 3, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
