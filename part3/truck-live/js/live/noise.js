// Small deterministic noise for the world builder (CPU side). Everything the drive builds comes from these, so the
// same stretch of road always looks the same and nothing needs storing.

export function hash1(i) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca77);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae3d);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function hash2(i, j) {
  return hash1(Math.imul(i | 0, 0x9e3779b1) ^ Math.imul(j | 0, 0x85ebca6b) ^ 0x5bd1e995);
}

// 1D gradient noise, about -0.5..0.5, smooth (C1)
export function noise1(x) {
  const i = Math.floor(x), f = x - i;
  const g0 = hash1(i) * 2 - 1, g1 = hash1(i + 1) * 2 - 1;
  const u = f * f * (3 - 2 * f);
  return (g0 * f + (g1 * (f - 1) - g0 * f) * u) * 1.0;
}

// 2D value noise, 0..1
export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm2(x, y, oct = 3) {
  let s = 0, a = 0.5, w = 0;
  for (let o = 0; o < oct; o++) {
    s += a * noise2(x, y);
    w += a;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 5.3;
    a *= 0.5;
  }
  return s / w;
}

export const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// mulberry32: a seeded generator for placing things inside one stretch
export function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
