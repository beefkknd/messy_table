// Pre-broken pieces: a rectangle cut into convex shards (a 2D Voronoi diagram, each cell the rectangle clipped by the
// half-planes nearer its own seed), and a builder that extrudes 2D outlines into solid prisms with flat faces. Every
// piece is a rigid body: its vertices carry the piece's pivot and its scripted motion (see lab-room.js).

// rectangle [0, w] x [0, h] cut by the Voronoi cells of seeds [[x, y], ...]; returns one convex polygon per seed
export function voronoiRect(w, h, seeds) {
  const out = [];
  for (let i = 0; i < seeds.length; i++) {
    let poly = [[0, 0], [w, 0], [w, h], [0, h]];
    const [ax, ay] = seeds[i];
    for (let j = 0; j < seeds.length && poly.length; j++) {
      if (j === i) continue;
      const [bx, by] = seeds[j], nx = bx - ax, ny = by - ay, c = (nx * (ax + bx) + ny * (ay + by)) / 2;
      poly = clip(poly, nx, ny, c);
    }
    if (poly.length >= 3 && area(poly) > 1e-4) out.push(poly);
  }
  return out;
}

// keep the part of a convex polygon where nx*x + ny*y <= c (Sutherland-Hodgman against one line)
function clip(poly, nx, ny, c) {
  const res = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length];
    const dp = nx * p[0] + ny * p[1] - c, dq = nx * q[0] + ny * q[1] - c;
    if (dp <= 0) res.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      res.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return res;
}

export function area(poly) {
  let a = 0;
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function centroid(poly) {
  let cx = 0, cy = 0, a = 0;
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length], w = p[0] * q[1] - q[0] * p[1];
    a += w;
    cx += (p[0] + q[0]) * w;
    cy += (p[1] + q[1]) * w;
  }
  return [cx / (3 * a), cy / (3 * a)];
}

// Seeds scattered over [0, w] x [0, h], denser toward (fx, fy): n seeds, density ~ 1 / (1 + (r / r0)^2).
export function seedsToward(w, h, n, fx, fy, r0, rnd) {
  const out = [];
  for (let tries = 0; out.length < n && tries < n * 200; tries++) {
    const x = rnd() * w, y = rnd() * h, r = Math.hypot(x - fx, y - fy);
    if (rnd() < 1 / (1 + (r / r0) ** 2) + 0.06) out.push([x, y]);
  }
  return out;
}

// Accumulates flat-faced solids into one set of arrays. A prism: a convex outline in the plane through `o` spanned by
// axes u, v (metres along each), extruded `depth` against the face normal n = u x v. Per vertex: position, normal and
// the caller's extra attributes, given per face as { front, back, side } objects of name -> array.
export function createSolids(attrs) {
  const pos = [], nor = [], extra = Object.fromEntries(Object.entries(attrs).map(([k]) => [k, []]));
  const put = (p, n, ex) => {
    pos.push(p[0], p[1], p[2]);
    nor.push(n[0], n[1], n[2]);
    for (const k in extra) extra[k].push(...ex[k]);
  };
  const at = (o, u, v, n, x, y, z) => [o[0] + u[0] * x + v[0] * y + n[0] * z, o[1] + u[1] * x + v[1] * y + n[1] * z, o[2] + u[2] * x + v[2] * y + n[2] * z];
  return {
    pos, nor, extra,
    // ex(face, x, y) -> attributes for a vertex at outline point (x, y) on face 'front' | 'back' | 'side'
    prism(o, u, v, poly, depth, ex) {
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const m = poly.length, F = poly.map(([x, y]) => at(o, u, v, n, x, y, 0)), B = poly.map(([x, y]) => at(o, u, v, n, x, y, -depth));
      const neg = [-n[0], -n[1], -n[2]];
      for (let k = 1; k < m - 1; k++) {
        const e0 = ex('front', ...poly[0]), e1 = ex('front', ...poly[k]), e2 = ex('front', ...poly[k + 1]);
        put(F[0], n, e0); put(F[k], n, e1); put(F[k + 1], n, e2);
        const b0 = ex('back', ...poly[0]), b1 = ex('back', ...poly[k + 1]), b2 = ex('back', ...poly[k]);
        put(B[0], neg, b0); put(B[k + 1], neg, b1); put(B[k], neg, b2);
      }
      for (let k = 0; k < m; k++) {
        const j = (k + 1) % m, dx = poly[j][0] - poly[k][0], dy = poly[j][1] - poly[k][1], l = Math.hypot(dx, dy) || 1;
        // outward edge normal in the plane: (dy, -dx) for a counter-clockwise outline
        const sn = [(u[0] * dy - v[0] * dx) / l, (u[1] * dy - v[1] * dx) / l, (u[2] * dy - v[2] * dx) / l];
        const a = ex('side', ...poly[k]), b = ex('side', ...poly[j]);
        put(F[k], sn, a); put(B[k], sn, a); put(B[j], sn, b);
        put(F[k], sn, a); put(B[j], sn, b); put(F[j], sn, b);
      }
    },
    // a free triangle list (curved pieces): points and normals given directly
    raw(points, normals, exs) {
      for (let i = 0; i < points.length; i++) put(points[i], normals[i], exs[i]);
    },
    get count() { return pos.length / 3; },
  };
}
