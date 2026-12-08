// The coast road: an endless centreline generated a metre at a time as the drive needs it, always the same for the same
// arc length s (metres from the start). Curvature is a smooth random spline held to a mean heading and a mean line by
// a damped spring, so the road wanders in bends and long sweepers but keeps the sea on its right for ever.
// World axes: y up; heading psi turns +x toward -z (a left turn is psi increasing); "right" is (sin psi, 0, cos psi).
// d is the signed offset from the centreline: negative toward the land, positive toward the sea.
import { hash1, noise1, ss } from './noise.js';

const N = 1 << 14; // samples kept (16 km): from well behind the truck to well ahead
const MASK = N - 1;
const KNOT = 150; // m between random curvature knots
const K_MAX = 1 / 150; // tightest bend 150 m
const SMOOTH = 350; // half window (m) of the smoothed heading used far from the road
export const LANE = 3.6;

// world point at (d, absolute height y) from a centreline frame: far from the road the offset turns toward the smoothed
// normal, so the land and the sea floor never fold over on the inside of a bend
export function placeAt(fr, d, y, out) {
  const w = ss(40, 160, Math.abs(d));
  out[0] = fr.x + d * (fr.nx * (1 - w) + fr.mx * w);
  out[1] = y;
  out[2] = fr.z + d * (fr.nz * (1 - w) + fr.mz * w);
  return out;
}

export function createRoad() {
  const x = new Float64Array(N), z = new Float64Array(N), psi = new Float64Array(N), kap = new Float64Array(N);
  const lat = new Float64Array(N), cum = new Float64Array(N); // lateral offset from the mean line; running sum of psi
  let lo = 0, hi = 0; // valid samples [lo, hi)

  // random curvature: Catmull-Rom through hashed knots, with straights (a quarter of the knots are near zero)
  function knot(i) {
    const a = hash1(i * 3 + 11);
    return (hash1(i * 7 + 3) * 2 - 1) * (a < 0.25 ? 0.08 : a < 0.6 ? 0.6 : 1);
  }
  function kRand(s) {
    const t = s / KNOT, i = Math.floor(t), f = t - i;
    const p0 = knot(i - 1), p1 = knot(i), p2 = knot(i + 1), p3 = knot(i + 2);
    const v = 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
    return v * (1 / 140);
  }

  function step() {
    const i = hi;
    if (i === 0) {
      x[0] = 0; z[0] = 0; psi[0] = 0; lat[0] = 0; cum[0] = 0;
    } else {
      const j = (i - 1) & MASK, p = psi[j];
      // spring to the mean heading (0) and the mean line (lat 0): natural wavelength ~2.5 km, damped
      let k = kRand(i - 0.5) - 0.0034 * p - lat[j] / 170000;
      k = K_MAX * Math.tanh(k / K_MAX);
      const pm = p + k * 0.5;
      const m = i & MASK;
      psi[m] = p + k;
      kap[m] = k;
      x[m] = x[j] + Math.cos(pm);
      z[m] = z[j] - Math.sin(pm);
      lat[m] = lat[j] + Math.sin(pm);
      cum[m] = cum[j] + psi[m];
    }
    hi++;
    if (hi - lo > N) lo = hi - N;
  }

  function ensure(s) {
    const need = Math.ceil(s) + SMOOTH + 2;
    while (hi <= need) step();
  }

  // linear read of a sampled array at fractional s
  function at(arr, s) {
    const i = Math.floor(s), f = s - i;
    if (i < lo || i + 1 >= hi) throw new Error(`road sample ${s.toFixed(1)} outside [${lo}, ${hi})`);
    return arr[i & MASK] * (1 - f) + arr[(i + 1) & MASK] * f;
  }

  const elevation = (s) => Math.max(34, 90 + 60 * noise1(s / 1700 + 0.3) + 18 * noise1(s / 520 + 7.1) + 3 * noise1(s / 180 + 2.7));
  const grade = (s) => (elevation(s + 1) - elevation(s - 1)) / 2;
  const curvature = (s) => at(kap, s);
  // superelevation: the road tips toward the inside of a bend (y += bank * d)
  const bank = (s) => Math.max(-0.05, Math.min(0.05, 9 * curvature(s)));

  // a vista turnout on the sea side about every 1.5 km: 0 none .. 1 full width
  function turnout(s) {
    const L = 900, j = Math.floor(s / L);
    let w = 0;
    for (let k = j - 1; k <= j + 1; k++) {
      if (hash1(k * 13 + 5) > 0.62) continue;
      const c = (k + 0.25 + 0.5 * hash1(k * 17 + 1)) * L, half = 40 + 45 * hash1(k * 19 + 2);
      w = Math.max(w, ss(half + 30, half, Math.abs(s - c)));
    }
    return w;
  }
  // guardrail on the sea side, with gaps and none at turnouts; 0..1 ramps over 6 m at its ends
  function guard(s) {
    const L = 260, j = Math.floor(s / L), f = s - j * L;
    const on = (k) => hash1(k * 23 + 7) < 0.78;
    let g = on(j) ? 1 : 0;
    if (on(j) !== on(j - 1)) g = on(j) ? ss(0, 6, f) : ss(6, 0, f);
    else if (on(j) !== on(j + 1)) g = on(j) ? ss(L, L - 6, f) : 0;
    return g * ss(0.35, 0.02, turnout(s));
  }

  // centreline frame at s into out: position (x, y, z), heading, right normal, smoothed right normal
  function frame(s, out = {}) {
    const i = Math.floor(s), f = s - i;
    const a = i & MASK, b = (i + 1) & MASK;
    if (i < lo || i + 1 >= hi) throw new Error(`road frame ${s.toFixed(1)} outside [${lo}, ${hi})`);
    out.x = x[a] + (x[b] - x[a]) * f;
    out.z = z[a] + (z[b] - z[a]) * f;
    out.y = elevation(s);
    out.psi = psi[a] + (psi[b] - psi[a]) * f;
    out.nx = Math.sin(out.psi);
    out.nz = Math.cos(out.psi);
    const i0 = Math.max(lo, i - SMOOTH), i1 = Math.min(hi - 1, i + SMOOTH);
    const sm = (cum[i1 & MASK] - cum[i0 & MASK]) / Math.max(1, i1 - i0);
    out.mx = Math.sin(sm);
    out.mz = Math.cos(sm);
    return out;
  }

  const fr = {};
  function place(s, d, y, out) {
    return placeAt(frame(s, fr), d, y, out);
  }

  // nearest road arc length and offset for a world point (x, z), from a guess (a few Newton steps along the tangent)
  const pf = {};
  function project(x, z, s = 0) {
    for (let k = 0; k < 6; k++) {
      frame(Math.max(lo + 1, Math.min(hi - 2, s)), pf);
      const step = (x - pf.x) * Math.cos(pf.psi) - (z - pf.z) * Math.sin(pf.psi);
      s += step;
      if (Math.abs(step) < 0.05) break;
    }
    frame(Math.max(lo + 1, Math.min(hi - 2, s)), pf);
    return { s, d: (x - pf.x) * pf.nx + (z - pf.z) * pf.nz };
  }

  return {
    placeAt, ensure, project, frame, place, elevation, grade, curvature, bank, turnout, guard,
    get range() { return [lo, hi]; },
    psiAt: (s) => at(psi, s),
  };
}
