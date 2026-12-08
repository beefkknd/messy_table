// The coast in cross-section: for any arc length s, the ground from the hills on the left, across the road, down to the
// sea on the right, as columns (d, absolute height, surface). The columns follow the features (cut toe, pavement edge,
// bluff edge, the top and foot of the sea cliff), so edges stay crisp along the road at any row spacing.
// Landward the road is cut into the hill: a rounded brow, a face of bedded rock in steps (the harder beds stand out as
// ledges), a talus apron at its foot, the ditch. Seaward, as on Big Sur: a short bluff that breaks off in a low rock
// scarp, a long steep slope of scrub and grass, then a dark rock cliff into the surf.
// Surface code per column: 0..1 how thick the scrub grows there; -1 bare rock; -1 - f the cut's face, f its height
// fraction (0 foot, 1 brow); -3 talus.
import { LANE } from './road.js';
import { noise1, fbm2, ss } from './noise.js';

const HILL_X = [500, 400, 320, 250, 192, 145, 108, 80, 58, 41, 28, 18, 11, 6, 2.5]; // m beyond the cut top
const SLOPE_T = [0.08, 0.2, 0.34, 0.5, 0.66, 0.8, 0.92, 1.0]; // down the vegetated slope
const ROCK_U = [0.3, 0.6, 0.85, 1.0]; // down the rock cliff
const UNDER = [6, 20, 50, 120]; // m out from the cliff foot
export const NCOL = HILL_X.length + 9 + 4 + 1 + 6 + SLOPE_T.length + ROCK_U.length + UNDER.length;

// Everything about the row at s that is not per column.
export function rowParams(road, s, p = {}) {
  p.s = s;
  p.E = road.elevation(s);
  p.bank = road.bank(s);
  p.turn = road.turnout(s);
  p.guard = road.guard(s);
  p.pave = LANE + 1.2 + 8.5 * p.turn; // sea-side pavement edge (shoulder widens into the turnout)
  p.cutH = 2.5 + 7 * ss(-0.45, 0.45, noise1(s / 230 + 1.7));
  p.slope = 0.45 + 0.34 * ss(-0.5, 0.5, noise1(s / 310 + 5.2));
  p.valley = ss(0.12, 0.42, noise1(s / 280 + 9.4)); // a canyon coming down to the road
  p.bluff = 2 + 9 * ss(-0.5, 0.5, noise1(s / 170 + 2.3)) + 4 * p.turn;
  p.top = p.E + p.bank * p.pave - 0.35 - 0.06 * p.bluff; // height of the bluff edge
  p.edge = p.pave + 1.6 + p.bluff; // where the slope down to the sea begins
  p.hc = Math.min(p.top - 8, 10 + 26 * ss(-0.45, 0.45, noise1(s / 260 + 6.3))); // height of the rock cliff
  // the slope's steepness, and coves and points: the shoreline swings in and out by tens of metres
  const cot1 = 0.62 + 0.45 * ss(-0.5, 0.5, noise1(s / 380 + 4.1));
  p.run1 = (p.top - p.hc) * cot1 + 40 * ss(-0.45, 0.45, noise1(s / 720 + 8.8));
  p.run2 = (p.hc + 2.5) * (0.12 + 0.32 * ss(-0.5, 0.5, noise1(s / 150 + 1.1))) + 1.5;
  // the cliff's line wanders: buttresses and clefts (shifts the foot of the slope, the cliff and the sea floor alike)
  p.crag = (3 + 0.08 * p.hc) * (fbm2(s / 22, 1.7, 2) - 0.5) + 3 * (fbm2(s / 61, 4.2, 2) - 0.5);
  p.foot = p.edge + p.run1 + p.crag; // top of the rock cliff
  p.shore = p.foot + p.run2;
  p.run = p.shore - p.edge; // bluff edge to the waterline
  // the cut: toe (the ditch's back), brow, the face's foot above its talus, two ledges between
  p.toeD = -LANE - 3.6;
  p.toeY = p.E + p.bank * (-LANE - 2) - 0.32;
  p.topD = p.toeD - p.cutH / 1.45;
  p.topY = p.toeY + p.cutH;
  p.footD = p.toeD - 0.6 - 0.05 * p.cutH;
  p.footY = p.toeY + 0.35 + 0.07 * p.cutH;
  const lipD = p.topD + 0.3, lipY = p.topY - 0.3, Hf = lipY - p.footY, small = Math.min(1, p.cutH / 5);
  const u1 = 0.3 + 0.16 * (noise1(s / 37 + 2.1) + 0.5), u2 = 0.62 + 0.16 * (noise1(s / 53 + 7.7) + 0.5); // ledge heights up the face
  const w1 = (0.2 + 0.55 * ss(-0.4, 0.4, noise1(s / 29 + 4.4))) * small, w2 = (0.15 + 0.5 * ss(-0.4, 0.4, noise1(s / 41 + 1.9))) * small;
  const run = p.footD - lipD - w1 - w2; // what the three faces share, by their heights
  const d2 = lipD + run * (1 - u2), d1 = d2 + w2 + run * (u2 - u1);
  p.ledges = [[d2, p.footY + Hf * u2], [d1, p.footY + Hf * u1]]; // each: the bench's back (d, y); the lip is w further out
  p.ledgeW = [w2, w1];
  p.lip = [lipD, lipY];
  // the sea-side bluff breaks off in a low scarp before the slope
  p.scarp = (1.1 + 2.8 * ss(-0.4, 0.4, noise1(s / 90 + 3.3))) * (1 - 0.7 * p.turn);
  p.scarpD = p.edge + 0.75 + 0.35 * ss(-0.4, 0.4, noise1(s / 23 + 6.1));
  return p;
}

// fills D, Y and K (surface code) for the row, NCOL columns from the far hills to the sea floor
export function rowColumns(p, D, Y, K) {
  const { s, E, bank } = p;
  let c = 0;
  const put = (d, y, k) => { D[c] = d; Y[c] = y; K[c++] = k; };
  // land: hills, then the cut (brow, face, ledges, talus), the ditch, gravel, shoulder, lane edge
  const { toeD, toeY, topD, topY } = p;
  for (const x of HILL_X) {
    const valley = 1 - 0.6 * p.valley * ss(4, 90, x);
    const rise = p.slope * x * valley + 0.38 * Math.max(0, x - 150) * (0.75 + 0.5 * fbm2(s / 700, 3.1, 2));
    // spurs and gullies running down the hillside: V-shaped gully floors, rounded spurs, wandering as they climb
    const g = noise1(s / 120 + 0.5 * noise1(x / 140 + 3.3) + x / 900);
    const a = Math.min(1, Math.abs(2 * g));
    const bumps = 12 * (fbm2(s / 90, x / 80 + 7, 3) - 0.5) * ss(2, 40, x);
    // scrub crowds into the gullies; the spurs stay grass
    const veg = Math.min(1, Math.max(0, 0.15 + 0.95 * Math.pow(1 - a, 1.6) + 0.5 * (fbm2(s / 60, x / 50, 2) - 0.5) + 0.3 * p.valley));
    put(topD - x, topY + rise + bumps + 46 * (Math.pow(a, 0.7) - 0.55) * ss(3, 140, x), veg);
  }
  // the brow: soil and grass rounding over into the face
  put(topD - 1.0, topY + p.slope * 0.85 - 0.1, 0.55);
  const [lipD, lipY] = p.lip, Hf = lipY - p.footY, fr = (y) => -1 - Math.min(1, Math.max(0, (y - p.footY) / Hf));
  // the face wanders a little in and out along the road (ribs and hollows), never past its neighbours
  const wob = (k, room) => room * 0.4 * (fbm2(s / 24, k * 3.1, 2) - 0.5);
  put(lipD, lipY + 0.25 * (fbm2(s / 26, 1.3, 2) - 0.5), fr(lipY) + 0.3);
  for (let k = 0; k < 2; k++) {
    const [d, y] = p.ledges[k], w = p.ledgeW[k], room = Math.min(0.6, w + 0.2);
    put(d + wob(k, room), y + 0.12 * (fbm2(s / 22, k + 4, 2) - 0.5), fr(y));
    put(d + w + wob(k + 5, room), y - 0.05 - 0.1 * w, fr(y - 0.1));
  }
  put(p.footD + wob(9, 0.3), p.footY, -1);
  put(toeD - 0.35, toeY + 0.1, -3);
  put(toeD, toeY, -3);
  put(-LANE - 2.8, toeY - 0.24, 0); put(-LANE - 2, E + bank * (-LANE - 2) - 0.05, 0);
  put(-LANE - 1, E + bank * (-LANE - 1), 0); put(-LANE, E - bank * LANE, 0);
  put(0, E, 0);
  put(LANE, E + bank * LANE, 0); put(p.pave, E + bank * p.pave, 0); put(p.pave + 0.9, E + bank * p.pave - 0.07, 0);
  // the bluff top, its rounded lip, the scarp where it breaks off
  put(p.edge - 0.7, p.top + 0.04, 0.3); put(p.edge - 0.15, p.top - 0.06, 0.35);
  put(p.edge + 0.3, p.top - 0.45 * p.scarp + 0.3 * (fbm2(s / 7, 2.2, 2) - 0.5), -1);
  const top2 = p.top - p.scarp;
  put(p.scarpD, top2, -1);
  // the vegetated slope: convex at the top, steepening down to the rock
  // ribs and runnels down the slope: they bulge out mid-slope, and scrub fills the runnels
  const rib = noise1(s / 70 + 2.9 + 0.4 * noise1(s / 230)), ra = Math.min(1, Math.abs(2 * rib));
  for (const t of SLOPE_T) {
    const rough = ss(0, 0.25, t) * (1 + 0.02 * (top2 - p.hc));
    const bulge = (0.1 * (top2 - p.hc) + 4) * (Math.pow(ra, 0.6) - 0.5) * Math.sin(Math.PI * Math.min(1, t * 1.1));
    const veg = Math.min(1, Math.max(0, 0.3 + 0.8 * (1 - ra) + 0.5 * (fbm2(s / 45, t * 4, 2) - 0.5)));
    put(p.scarpD + t * (p.run1 - 0.75) + bulge + rough * 1.5 * (fbm2(s / 13, t * 6, 3) - 0.5) + p.crag * ss(0.75, 1, t),
      top2 - (top2 - p.hc) * Math.pow(t, 1.35) + rough * 2.2 * (fbm2(s / 9 + 3, t * 9, 2) - 0.5), veg);
  }
  // the rock cliff into the sea: rugged, broken into buttresses and clefts
  for (const u of ROCK_U) {
    put(p.foot + u * p.run2 + 0.25 * p.run2 * (fbm2(s / 19, u * 3 + 1, 2) - 0.5), (p.hc + 2.5) * (1 - Math.pow(u, 0.8)) - 2.5 + 1.5 * (fbm2(s / 17, u * 7, 2) - 0.5), -1);
  }
  for (const u of UNDER) put(p.shore + u, -4 - 0.22 * u - 5 * fbm2(s / 60, u / 40, 2), -1);
  // columns strictly in order across the row: where the wobbles cross, the mesh would fold over itself
  for (let k = 1; k < c; k++) if (D[k] < D[k - 1] + 0.04) D[k] = D[k - 1] + 0.04;
}

// ground height at (s, d), exactly as the full-detail mesh has it (linear between columns)
const P = {}, D = new Float64Array(NCOL), Y = new Float64Array(NCOL), K = new Float32Array(NCOL);
export function groundAt(road, s, d) {
  rowColumns(rowParams(road, s, P), D, Y, K);
  if (d <= D[0]) return Y[0];
  for (let c = 1; c < NCOL; c++) {
    if (d <= D[c]) return Y[c - 1] + ((Y[c] - Y[c - 1]) * (d - D[c - 1])) / Math.max(1e-6, D[c] - D[c - 1]);
  }
  return Y[NCOL - 1];
}
export function rowAt(road, s) {
  const p = rowParams(road, s, {}), d = new Float64Array(NCOL), y = new Float64Array(NCOL), k = new Float32Array(NCOL);
  rowColumns(p, d, y, k);
  return { p, D: d, Y: y, K: k };
}
