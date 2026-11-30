// The Goat Path's hillside (content/act2/goat_path.js, 16 × 42, and what lies past its edges),
// modeled as ONE continuous piece of ground: a fine height field shaped from the path's own
// tiles (iso-art reads them from goat_path-iso.js's GOAT_LAYOUT), with irregular ledges and
// cliffs, crags on the steep faces, scree, boulders, and scattered vegetation, cut at the sea.
// The sheet (sheets/goatpath.mjs) renders it in screen chunks and cuts the result into one
// floor piece per tile by where each pixel's ray hit the ground, so there are no joins.
//
// World units are the map's: tile (x, y) spans [x, x+1) × [y, y+1); z in tiles (40 px).
//
// Heights of rock are free, but capped: no ground in front of a place Cheryl (or a prop) can
// stand rises above her feet on screen (cap()), so every piece can be a floor drawn before
// people and never hides anyone.

import { NEAR } from '../lib/sdf.mjs';
import { mat, hex, mix } from '../lib/render.mjs';
import { hash3, vnoise, fbm, rng, voronoi } from '../lib/noise.mjs';
import { GOAT_LAYOUT as GL } from '../../game/src/content/act2/goat_path-iso.js';

export const DOMAIN = { XA: -16, XB: 40, YA: -22, YB: 56 };
const { XA, XB, YA, YB } = DOMAIN;
const N = 16; // fine cells per tile
const NX = (XB - XA) * N, NY = (YB - YA) * N;
const SEA = GL.SEA / 40; // -1
const PI = Math.PI;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, t) => { const x = clamp((t - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;
const key = (x, y) => `${x},${y}`;

// ---- The layout -------------------------------------------------------------------------

const isWalk = (x, y) => GL.top.has(key(x, y));
const topOf = (x, y) => GL.top.get(key(x, y)) / 40;
const isStep = (x, y) => isWalk(x, y) && GL.isStep(x, y);
const [YX0, YY0, YX1, YY1] = GL.YARD;
const isYard = (x, y) => x >= YX0 && x <= YX1 && y >= YY0 && y <= YY1 && !isWalk(x, y);
const isView = (x, y) => GL.VIEW.some(([a, b]) => a === x && b === y);
export const isQuay = (x, y) => y >= 39 && y <= 41 && x >= 9;
const inMap = (x, y) => x >= 0 && y >= 0 && x < GL.W && y < GL.H;
const [CAVEX, CAVEY] = GL.CAVE;

// The island's west coast: sea west of it (and west of the path's foot, rows 38+, so the
// cave's block stands out of the water), and south of row 41.
// (North of the top landing the coast swings out west, so the Back goes on above the path.)
const coastX = (y) => (y >= 37.92 ? 1.96 : -2.2 - 7 * sstep(6, -8, y) + (fbm(y * 0.11, 3.1, 0, 3) - 0.5) * 2.4);
const isSeaPt = (x, y) => x < coastX(y) || (y >= 42 && !(x >= 9 && y < 42));

// Heights past the map's edges (tiles), before the shaping.
function farHeight(x, y) {
  if (isSeaPt(x, y)) return -2.6;
  if (y >= 39 && y < 42 && x >= 9) return 0;
  const n = (fbm(x * 0.13, y * 0.13, 5, 3) - 0.5) * 2;
  if (y < 0) {
    // North: the Back goes on, a crest a little above the top landing, falling to the sea.
    const crest = 21.2 + 1.4 * n + 0.04 * Math.max(0, x - 10);
    return lerp(-2.6, crest, sstep(coastX(y), coastX(y) + 5.5, x));
  }
  if (x >= 16) {
    // East: the hill (Lamp Street's) falling south toward the lower town at the Bilge.
    if (y >= 27) return 0.6 + 0.4 * n;
    const s = sstep(3, 27, y);
    return lerp(21, 3.4, s) + 0.06 * (x - 16) * (1 - s) + 1.0 * n;
  }
  return null;
}

// ---- Observers: where people and props stand, for the cap ----------------------------------

const OBS = []; // { s, c, z } with s = x + y of the point, c = x − y, z its feet (tiles)
function addObs(px, py, z) { OBS.push({ s: px + py, c: px - py, z }); }
for (const [k] of GL.top) {
  const [x, y] = k.split(',').map(Number);
  const f = GL.floor(x, y) / 40;
  addObs(x + 0.5, y + 0.5, f);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    if (isWalk(x + dx, y + dy)) addObs(x + 0.5 + dx / 2, y + 0.5 + dy / 2, (f + GL.floor(x + dx, y + dy) / 40) / 2);
  }
}
for (let y = YY0; y <= YY1; y++) for (let x = YX0; x <= YX1; x++) if (isYard(x, y)) addObs(x + 0.5, y + 0.5, 13);
for (const [x, y] of GL.VIEW) addObs(x + 0.5, y + 0.5, 9);
const OB = new Map();
for (const o of OBS) { const b = Math.round(o.c * 2); if (!OB.has(b)) OB.set(b, []); OB.get(b).push(o); }

/** The highest ground may stand at (x, y) without rising in front of anyone's feet (tiles). */
export function cap(x, y) {
  const s = x + y, c = x - y, b = Math.round(c * 2);
  let m = Infinity;
  for (let k = b - 1; k <= b + 1; k++) {
    const l = OB.get(k);
    if (!l) continue;
    for (const o of l) if (s > o.s && Math.abs(o.c - c) < 0.55) m = Math.min(m, o.z + 0.4 * (s - o.s) - 0.06);
  }
  return m;
}

// ---- The coarse design: rock between the fixed places, relaxed smooth (Laplace) --------------

// variant 'bilge': the same hillside seen from the Bilge (sheet bilgehill), where the ground east
// of the Goat Path's map (x 15+, from row 28 down, the Bilge's own tiles) is let down below the
// sea, so the cliff's foot shows its east faces down to the Bilge's quays and canal.
function design(variant = 'goat') {
  const HN = 2, W2 = (XB - XA) * HN, H2 = (YB - YA) * HN;
  const v = new Float32Array(W2 * H2), fixed = new Uint8Array(W2 * H2);
  for (let j = 0; j < H2; j++) for (let i = 0; i < W2; i++) {
    const x = XA + (i + 0.5) / HN, y = YA + (j + 0.5) / HN, tx = Math.floor(x), ty = Math.floor(y), k = j * W2 + i;
    let f = null;
    if (isWalk(tx, ty)) f = topOf(tx, ty) - (isStep(tx, ty) ? y - ty : 0);
    else if (isQuay(tx, ty)) f = 0;
    else if (variant === 'bilge' && x >= 15 && y >= 27.5) f = -1.6;
    else if (isYard(tx, ty)) f = 13;
    else if (isView(tx, ty)) f = 9;
    else if (isSeaPt(x, y)) f = -2.6;
    else if (x >= CAVEX - 1 && x < CAVEX + 1 && y >= CAVEY - 1 && y < CAVEY + 1) f = 2.7; // the cave's block
    else if (x < -2 || x >= 18 || y < -3 || y >= 43) f = farHeight(x, y);
    if (f != null) { v[k] = f; fixed[k] = 1; } else v[k] = 10;
  }
  for (let it = 0; it < 1500; it++) {
    for (let j = 1; j < H2 - 1; j++) for (let i = 1; i < W2 - 1; i++) {
      const k = j * W2 + i;
      if (fixed[k]) continue;
      const a = (v[k - 1] + v[k + 1] + v[k - W2] + v[k + W2]) / 4;
      v[k] += 1.85 * (a - v[k]);
    }
  }
  return (x, y) => {
    const fx = clamp((x - XA) * HN - 0.5, 0, W2 - 1.001), fy = clamp((y - YA) * HN - 0.5, 0, H2 - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, w = fy - j;
    const a = v[j * W2 + i], b = v[j * W2 + i + 1], c = v[(j + 1) * W2 + i], d = v[(j + 1) * W2 + i + 1];
    return lerp(lerp(a, b, u), lerp(c, d, u), w);
  };
}

// ---- The fine height field ----------------------------------------------------------------

// Zones (per fine cell): what the ground is.
export const Z = { ROCK: 0, PATH: 1, STEP: 2, YARD: 3, LEDGE: 4, QUAY: 5, MARGIN: 6, SPILL: 7 };

// The cross-stones on level legs (0–1 across a bar): on about one tile in three, a stone laid
// across the way at a quarter or three quarters of the tile (never under the tile's middle).
function barDir(tx, ty) { return isWalk(tx - 1, ty) || isWalk(tx + 1, ty) ? 'x' : 'y'; }
function barAt(x, y, tx, ty) {
  if (hash3(tx, ty, 71) > 0.13) return 0;
  const u0 = hash3(tx, ty, 73) < 0.5 ? 0.22 + 0.08 * hash3(tx, ty, 75) : 0.7 + 0.08 * hash3(tx, ty, 75);
  const along = barDir(tx, ty) === 'x' ? x - tx : y - ty, across = barDir(tx, ty) === 'x' ? y : x;
  const w = 0.035 + 0.012 * Math.sin(across * 9 + tx);
  const off = along - u0 - 0.02 * Math.sin(across * 5.3 + ty);
  return sstep(w + 0.012, w - 0.008, Math.abs(off)) * sstep(0.1, 0.25, fbm(across * 2.2, tx * 3 + ty, 77, 2) + 0.15);
}

// A flight's surface across one step tile: four risers, wobbling a little along the step.
function stepSurface(x, y, tx, ty) {
  const ly = y - ty;
  let h = topOf(tx, ty);
  for (let i = 0; i < 4; i++) {
    const r = 0.125 + 0.25 * i + 0.035 * (vnoise(x * 2.6, i * 7 + ty * 31, 3) - 0.5) * 2;
    h -= 0.25 * sstep(r - 0.018, r + 0.018, ly);
  }
  return h;
}

// The rock surface from the design: smooth, then cut into irregular ledges (strata) whose
// height, phase and riser width wander, so cliffs run across the tile grid, not along it.
// The ledges are strong where the ground is steep and fade out on gentle slopes (which would
// otherwise read as contour lines), patchily, with their spacing changing from place to place.
function shapeRock(r, x, y, slope = 2) {
  if (r < -1.5) return r;
  const S = 0.9 + 1.8 * fbm(x * 0.21 + 5.3, y * 0.21, 1, 2);
  const ph = 2.4 * fbm(x * 0.27, y * 0.27 + 9.1, 2, 3);
  const k = 0.22 + 0.3 * fbm(x * 0.45 + 3.7, y * 0.45, 3, 2);
  const u = (r + ph) / S, i = Math.floor(u), f = u - i;
  const amt = clamp(0.5 + 0.5 * sstep(0.5, 1.4, slope) + 0.9 * (fbm(x * 0.3 + 11, y * 0.3, 6, 2) - 0.5), 0.2, 1);
  let g = lerp(r, (i + sstep(1 - k, 1, f)) * S - ph, amt);
  // Low swells on the ledges, and the ledges' tops tipping a little outward.
  g += 0.09 * (fbm(x * 1.7, y * 1.7, 4, 3) - 0.5) * 2;
  return g;
}

const TERRAINS = {};
export function terrain(variant = 'goat') {
  if (TERRAINS[variant]) return TERRAINS[variant];
  let T;
  const t0 = Date.now();
  const R = design(variant);
  const G = new Float32Array(NX * NY), ZN = new Uint8Array(NX * NY);
  const RK = new Float32Array(NX * NY); // the rock surface everywhere (before the path's own)
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const x = XA + (i + 0.5) / N, y = YA + (j + 0.5) / N;
    RK[j * NX + i] = R(x, y);
  }
  // Blur the design a quarter tile (bilinear creases on the half-tile grid would show in the ledges).
  blur(RK, NX, NY, 4); blur(RK, NX, NY, 4);
  // The trodden way: the walkable tiles' footprint blurred a third of a tile (W: 1 deep in the
  // path, ½ on its tile edges, rounding its corners), and the path's height carried out past its
  // edges (PH). The path is drawn where W, wobbled and widened or narrowed by noise (MK), passes
  // ½: so its edges wander within its tiles and out over rock that stands at about its height.
  const WK = new Float32Array(NX * NY), WZ = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, x = XA + (i + 0.5) / N, y = YA + (j + 0.5) / N, tx = Math.floor(x), ty = Math.floor(y);
    let z = null;
    if (isQuay(tx, ty)) z = 0;
    else if (isWalk(tx, ty)) z = isStep(tx, ty) ? stepSurface(x, y, tx, ty) : topOf(tx, ty);
    else if (isYard(tx, ty)) z = 13;
    if (z != null) { WK[k] = 1; WZ[k] = z; }
  }
  const W = Float32Array.from(WK), PH = Float32Array.from(WZ);
  blur(W, NX, NY, 5); blur(W, NX, NY, 5); blur(PH, NX, NY, 5); blur(PH, NX, NY, 5);
  for (let k = 0; k < NX * NY; k++) PH[k] = W[k] > 0.02 ? PH[k] / W[k] : -99;
  const W2 = Float32Array.from(W); blur(W2, NX, NY, 6);
  const MK = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, x = XA + (i + 0.5) / N, y = YA + (j + 0.5) / N;
    // Always a ragged margin where the way meets rock, from a hair to a third of a tile deep.
    const wv = 0.04 + 0.46 * clamp(0.55 * vnoise(x * 3.3, y * 3.3, 50) + 0.45 * fbm(x * 0.9, y * 0.9, 51, 2) - 0.1, 0, 1);
    MK[k] = W[k] < 0.5 ? W[k] + 0.32 * (vnoise(x * 2.6, y * 2.6, 52) - 0.5) * 2 + 0.1 : W[k] - wv + 0.06;
  }
  const rkSlope = (k) => {
    const i = k % NX, j = (k / NX) | 0;
    if (i < 1 || j < 1 || i >= NX - 1 || j >= NY - 1) return 2;
    return Math.hypot(RK[k + 1] - RK[k - 1], RK[k + NX] - RK[k - NX]) * N / 2;
  };
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, x = XA + (i + 0.5) / N, y = YA + (j + 0.5) / N;
    const tx = Math.floor(x), ty = Math.floor(y);
    let g = shapeRock(RK[k], x, y, rkSlope(k)), zone = Z.ROCK;
    if (!isWalk(tx, ty) && !isQuay(tx, ty) && !isYard(tx, ty) && !isView(tx, ty)) {
      // The path spills over rock at about its own height (it swings wide round corners).
      if (MK[k] > 0.5 && W[k] > 0.05 && Math.abs(g - PH[k]) < 0.4) { g = PH[k]; zone = Z.SPILL; }
      g = Math.min(g, cap(x, y));
    }
    if (isQuay(tx, ty)) { g = 0; zone = Z.QUAY; }
    else if (isWalk(tx, ty) || (isYard(tx, ty) && tx >= 6)) {
      // (Mott's yard beside the shack gets the same worn, broken edges as the path.)
      const yard = !isWalk(tx, ty);
      const p = yard ? 13 : isStep(tx, ty) ? stepSurface(x, y, tx, ty) : topOf(tx, ty);
      zone = yard ? (MK[k] < 0.5 ? Z.MARGIN : Z.YARD) : isStep(tx, ty) ? Z.STEP : MK[k] < 0.5 ? Z.MARGIN : Z.PATH;
      g = p;
      // A cross-stone (a water bar, a tread) now and then on a level leg, clear of the middle.
      if (!yard && !isStep(tx, ty)) {
        const bar = barAt(x, y, tx, ty);
        if (bar > 0) g += 0.035 * bar;
      }
      // The margins: rock behind steps in over the edge a little; the edge over a drop crumbles.
      const lx = x - tx, ly = y - ty;
      for (const [d, nx, ny] of [[ly, tx, ty - 1], [1 - ly, tx, ty + 1], [lx, tx - 1, ty], [1 - lx, tx + 1, ty]]) {
        if (isWalk(nx, ny) || isQuay(nx, ny) || isYard(nx, ny)) continue;
        const along = nx === tx ? x : y;
        // The rock across that edge, a little way out (here, inside the path, the design is the path's).
        const ox = (nx - tx) * (d + 0.3), oy = (ny - ty) * (d + 0.3);
        const kk = clamp(j + Math.round(oy * N), 0, NY - 1) * NX + clamp(i + Math.round(ox * N), 0, NX - 1);
        const rock = Math.min(shapeRock(RK[kk], x + ox, y + oy, rkSlope(kk)), cap(x + ox, y + oy));
        if (rock > p + 0.05) {
          const m = 0.03 + 0.12 * fbm(along * 3.1, nx * 7 + ny * 13, 5, 2);
          if (d < m) { g = Math.max(g, Math.min(rock, cap(x, y))); zone = Z.ROCK; }
        } else if (rock < p - 0.05 && !isStep(tx, ty)) {
          // Over a drop the lip breaks back into the tile where the trodden way narrows.
          const m = 0.02 + 0.07 * fbm(along * 3.7, nx * 5 + ny * 11, 6, 2);
          if (d < m) g = Math.min(g, lerp(p, rock, sstep(m, 0, d) * 0.5));
          const br = sstep(0.64, 0.36, MK[k]) * sstep(0.36, 0.03, d);
          if (br > 0) g = Math.min(g, lerp(p, Math.max(rock, p - 1.4), br * 0.9));
        }
      }
    } else if (isYard(tx, ty)) { g = 13 + 0.02 * (fbm(x * 3, y * 3, 7, 2) - 0.5); zone = Z.YARD; }
    else if (isView(tx, ty)) {
      g = 9 + 0.03 * (fbm(x * 2, y * 2, 8, 2) - 0.5);
      zone = Z.LEDGE;
      // The ledge's own seaward lip, worn round.
      if (x - tx < 0.12) g -= 0.15 * sstep(0.12, 0, x - tx);
    }
    G[k] = g; ZN[k] = zone;
  }
  // Soften the steps between cells (an infinitely steep edge would stall the ray march), but
  // keep the path's walking surface exact away from its edges.
  const G0 = Float32Array.from(G);
  blur(G, NX, NY, 1);
  for (let k = 0; k < NX * NY; k++) {
    if (ZN[k] === Z.PATH || ZN[k] === Z.MARGIN || ZN[k] === Z.QUAY || ZN[k] === Z.YARD || ZN[k] === Z.LEDGE) {
      // exact unless a neighbor differs
      const i = k % NX, j = (k / NX) | 0;
      let same = true;
      for (let dj = -1; dj <= 1 && same; dj++) for (let di = -1; di <= 1; di++) {
        const kk = (j + dj) * NX + i + di;
        if (kk < 0 || kk >= NX * NY || Math.abs(G0[kk] - G0[k]) > 0.01) { same = false; break; }
      }
      if (same) G[k] = G0[k];
    }
  }
  // Slope, and its local maximum over a quarter tile (the march's safe step near cliffs).
  const SL = new Float32Array(NX * NY), GX = new Float32Array(NX * NY), GY = new Float32Array(NX * NY);
  for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
    const k = j * NX + i;
    GX[k] = (G[k + 1] - G[k - 1]) * N / 2; GY[k] = (G[k + NX] - G[k - NX]) * N / 2;
    SL[k] = Math.hypot(GX[k], GY[k]);
  }
  const LL = maxFilter(SL, NX, NY, 4);
  // Where rock stands over the path close by (the bank on its inner side): damp, roots.
  const HI = maxFilter(G, NX, NY, 6), BANK = new Float32Array(NX * NY);
  for (let k = 0; k < NX * NY; k++) BANK[k] = ZN[k] === Z.PATH || ZN[k] === Z.SPILL || ZN[k] === Z.MARGIN ? clamp((HI[k] - G[k] - 0.25) / 0.6, 0, 1) : 0;
  T = { G, ZN, SL, GX, GY, LL, RK, MK, W, W2, PH, BANK, t: Date.now() - t0 };
  T.objects = scatter(T);
  buildBounds(T);
  T.t = Date.now() - t0;
  TERRAINS[variant] = T;
  return T;
}

function blur(a, w, h, r) {
  const tmp = new Float32Array(a.length);
  for (let j = 0; j < h; j++) {
    let s = 0;
    const row = j * w;
    for (let i = -r; i <= r; i++) s += a[row + clamp(i, 0, w - 1)];
    for (let i = 0; i < w; i++) {
      tmp[row + i] = s / (2 * r + 1);
      s += a[row + clamp(i + r + 1, 0, w - 1)] - a[row + clamp(i - r, 0, w - 1)];
    }
  }
  for (let i = 0; i < w; i++) {
    let s = 0;
    for (let j = -r; j <= r; j++) s += tmp[clamp(j, 0, h - 1) * w + i];
    for (let j = 0; j < h; j++) {
      a[j * w + i] = s / (2 * r + 1);
      s += tmp[clamp(j + r + 1, 0, h - 1) * w + i] - tmp[clamp(j - r, 0, h - 1) * w + i];
    }
  }
}

function maxFilter(a, w, h, r) {
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let m = -Infinity;
    for (let d = -r; d <= r; d++) { const ii = clamp(i + d, 0, w - 1); m = Math.max(m, a[j * w + ii]); }
    tmp[j * w + i] = m;
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let m = -Infinity;
    for (let d = -r; d <= r; d++) { const jj = clamp(j + d, 0, h - 1); m = Math.max(m, tmp[jj * w + i]); }
    out[j * w + i] = m;
  }
  return out;
}

const cellOf = (x, y) => {
  const i = clamp(Math.floor((x - XA) * N), 0, NX - 1), j = clamp(Math.floor((y - YA) * N), 0, NY - 1);
  return j * NX + i;
};
function sampleG(G, x, y) {
  const fx = clamp((x - XA) * N - 0.5, 0, NX - 1.001), fy = clamp((y - YA) * N - 0.5, 0, NY - 1.001);
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, w = fy - j, k = j * NX + i;
  return lerp(lerp(G[k], G[k + 1], u), lerp(G[k + NX], G[k + NX + 1], u), w);
}
export const heightAt = (x, y) => sampleG(terrain().G, x, y);
export const zoneAt = (x, y) => terrain().ZN[cellOf(x, y)];

// ---- Vegetation, boulders and stones -------------------------------------------------------

// Kinds: gorse (dark spiny green, yellow flowers), thyme (low grey-green cushion, mauve),
// grass (a yellow-green tuft), shrub (lentisk: a dark olive mound), thrift (sea pinks by the
// water), fern (in damp shade under cliffs: bright green), boulder, stone.
function scatter(T) {
  const out = [];
  const R = rng(4242);
  const nearPath = (x, y, m) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const tx = Math.floor(x + dx * m), ty = Math.floor(y + dy * m);
      if (isWalk(tx, ty) || isQuay(tx, ty) || isYard(tx, ty) || isView(tx, ty)) return true;
    }
    return false;
  };
  const fits = (x, y, r, top) => {
    for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7]]) if (top > cap(x + dx, y + dy)) return false;
    return true;
  };
  // Concavity: how far the ground a little way round stands above this point (cliff feet, hollows).
  const hollow = (x, y, g) => {
    let m = 0;
    for (let a = 0; a < 6; a++) { const h = sampleG(T.G, x + Math.cos(a) * 0.45, y + Math.sin(a) * 0.45); m = Math.max(m, h - g); }
    return m;
  };
  const SP = 0.26;
  for (let y = YA + 0.5; y < YB - 0.5; y += SP) for (let x = XA + 0.5; x < XB - 0.5; x += SP) {
    const px = x + (R() - 0.5) * SP, py = y + (R() - 0.5) * SP;
    const k = cellOf(px, py);
    if (T.ZN[k] === Z.MARGIN || (T.ZN[k] === Z.PATH && T.MK[k] < 0.62)) {
      // Tufts, a little thyme and loose stones on the trodden way's margins, clear of the middle.
      const tx = Math.floor(px), ty = Math.floor(py);
      if (Math.max(Math.abs(px - tx - 0.5), Math.abs(py - ty - 0.5)) < 0.3) continue;
      if (ty === GL.JUGS[1] && tx >= GL.JUGS[0] && tx < GL.JUGS[0] + GL.JUGS[2]) continue; // under Mott's jugs
      const u = R();
      if (u > 0.55) continue;
      const g = sampleG(T.G, px, py);
      const kind = u < 0.28 ? 'grass' : u < 0.42 ? 'stone' : 'thyme';
      const r = kind === 'grass' ? 0.05 + R() * 0.04 : kind === 'stone' ? 0.035 + R() * 0.04 : 0.06 + R() * 0.05;
      const h = kind === 'stone' ? r * 0.6 : kind === 'grass' ? r * 1.1 : r * 0.45;
      if (fits(px, py, r, g + h * 1.4)) out.push({ kind, x: px, y: py, g: g - 0.01, r, h, a: R() * PI, e: 0.75 + R() * 0.5, seed: (R() * 1e6) | 0 });
      continue;
    }
    if (T.ZN[k] !== Z.ROCK) continue;
    const g = sampleG(T.G, px, py);
    if (g < SEA + 0.15) continue;
    const sl = T.SL[k];
    if (sl > 1.6) continue;
    const onPath = nearPath(px, py, 0.18);
    const hol = Math.min(2, hollow(px, py, g));
    const clump = fbm(px * 0.42, py * 0.42, 11, 3);
    const moist = fbm(px * 0.3 + 7, py * 0.3, 12, 2) + hol * 0.12;
    const coast = g < 1.2;
    let dens = 0.06 + 0.75 * sstep(0.42, 0.68, clump) + 0.25 * sstep(0.2, 1.2, hol);
    if (sl > 0.8) dens *= 0.35;
    if (onPath) dens *= 0.9; // scrub crowds the path's edges
    const u = R();
    if (u > dens) {
      // Bare rock: now and then a boulder or a stone, more at the feet of cliffs (scree).
      const pb = 0.03 + 0.22 * sstep(0.3, 1.5, hol) + (sl > 0.5 && sl < 1.4 ? 0.06 : 0);
      if (R() < pb) {
        const big = R() < 0.25 && !onPath;
        const r = big ? 0.16 + R() * 0.2 : 0.05 + R() * 0.07;
        const h = r * (0.55 + R() * 0.4);
        if (fits(px, py, r, g + h * 1.4)) out.push({ kind: big ? 'boulder' : 'stone', x: px, y: py, g, r, h, a: R() * PI, e: 0.7 + R() * 0.5, seed: (R() * 1e6) | 0 });
      }
      continue;
    }
    let kind;
    const s = R();
    if (coast && s < 0.45) kind = 'thrift';
    else if (hol > 0.6 && moist > 0.6 && s < 0.35) kind = 'fern';
    else if (onPath) kind = s < 0.7 ? 'grass' : 'thyme';
    else {
      const sp = fbm(px * 0.25 + 3, py * 0.25, 13, 2);
      if (s < 0.3) kind = 'grass';
      else if (sp > 0.55) kind = s < 0.75 ? 'gorse' : 'shrub';
      else if (sp < 0.42) kind = s < 0.7 ? 'thyme' : 'gorse';
      else kind = s < 0.55 ? 'shrub' : s < 0.8 ? 'thyme' : 'gorse';
    }
    const size = { gorse: [0.16, 0.3, 0.9], thyme: [0.1, 0.18, 0.45], grass: [0.06, 0.11, 1.1], shrub: [0.2, 0.36, 0.75], thrift: [0.06, 0.1, 0.55], fern: [0.1, 0.18, 0.7] }[kind];
    let r = size[0] + R() * (size[1] - size[0]);
    if (onPath) r *= 0.6;
    const h = r * size[2] * (0.8 + R() * 0.4);
    if (!fits(px, py, r, g + h)) continue;
    out.push({ kind, x: px, y: py, g: g - 0.02, r, h, a: R() * PI, e: 0.75 + R() * 0.5, seed: (R() * 1e6) | 0 });
  }
  return out;
}

// Coarse height bounds for skipping empty air: per cell, the highest ground or thing within
// one cell round it, for cells of 4 tiles, 1 tile and a quarter tile.
function buildBounds(T) {
  const A = 0.14; // the crag displacement's reach
  const top = new Float32Array(NX * NY);
  for (let k = 0; k < NX * NY; k++) top[k] = T.G[k] + A;
  for (const o of T.objects) {
    const i0 = Math.floor((o.x - o.r - XA) * N), i1 = Math.floor((o.x + o.r - XA) * N);
    const j0 = Math.floor((o.y - o.r - YA) * N), j1 = Math.floor((o.y + o.r - YA) * N);
    for (let j = Math.max(0, j0); j <= Math.min(NY - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(NX - 1, i1); i++) top[j * NX + i] = Math.max(top[j * NX + i], o.g + o.h * 1.6 + 0.04);
  }
  T.levels = [4, 1, 0.25].map((size) => {
    const c = Math.round(size * N), w = Math.ceil(NX / c), h = Math.ceil(NY / c);
    const m = new Float32Array(w * h).fill(-Infinity);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const kk = Math.floor(j / c) * w + Math.floor(i / c); if (top[j * NX + i] > m[kk]) m[kk] = top[j * NX + i]; }
    const m3 = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let v = -Infinity;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < w && jj < h) v = Math.max(v, m[jj * w + ii]); }
      m3[j * w + i] = v;
    }
    return { size, c, w, h, m: m3 };
  });
  // Things by tile, for the distance function.
  const TW = XB - XA, TH = YB - YA;
  T.bins = Array.from({ length: TW * TH }, () => []);
  for (const o of T.objects) {
    const reach = o.r * 1.3 + 0.02;
    for (let ty = Math.floor(o.y - reach); ty <= Math.floor(o.y + reach); ty++) for (let tx = Math.floor(o.x - reach); tx <= Math.floor(o.x + reach); tx++) {
      if (tx >= XA && ty >= YA && tx < XB && ty < YB) T.bins[(ty - YA) * TW + (tx - XA)].push(o);
    }
  }
  let zmax = -Infinity;
  for (let k = 0; k < NX * NY; k++) zmax = Math.max(zmax, top[k]);
  T.zmax = zmax + 0.3;
}

// ---- The cave at the waterline ------------------------------------------------------------

// An arched mouth in the south face of the rock at (1, 37), narrowing and lowering inward.
const CX = CAVEX + 0.52, CY = CAVEY + 1.0;
function tunnel(x, y, z) {
  const q = clamp((CY + 0.05 - y) / 1.0, 0, 1);
  const hw = 0.44 * (1 - 0.45 * q) + (vnoise(y * 7, z * 7, 41) - 0.5) * 0.06;
  const hz = 1.5 * (1 - 0.4 * q), zs = hz - hw, xc = x - CX + 0.04 * Math.sin(y * 4);
  const zz = z - SEA;
  const d2 = zz < zs ? Math.abs(xc) - hw : Math.hypot(xc, zz - zs) - hw;
  return Math.max(d2, CY - 1.05 - y);
}
const nearCave = (x, y, z) => x > CX - 0.8 && x < CX + 0.8 && y > CY - 1.3 && y < CY + 0.4 && z < SEA + 1.4;

// ---- The distance function -----------------------------------------------------------------

// The retaining wall under a path's edge: on the steep ground just outside the path, from its
// level down about 50 px. Returns { f (0–1, how much wall), course, stone, joint, bulge } or null.
// Courses of rough laid stone ~4–5 px tall, stones a fifth to a third of a tile long, staggered.
function wallAt(T, k, x, y, z, nx = 0, ny = 1) {
  const W = T.W[k], ph = T.PH[k];
  if (W < 0.1 || ph < -50 || T.ZN[k] === Z.STEP || T.SL[k] < 1.2) return null;
  const dz = ph - z;
  if (dz < -0.02 || dz > 1.45) return null;
  const f = sstep(0.1, 0.22, W) * sstep(1.45, 1.1, dz) * sstep(1.2, 2.2, T.SL[k]);
  if (f <= 0) return null;
  const cz = dz / 0.115, ci = Math.floor(cz), fz = cz - ci;
  const along = (Math.abs(nx) > Math.abs(ny) ? y : x) * 4.2 + hash3(ci, 3, 17) * 3 + 0.35 * vnoise(x * 3, y * 3, ci);
  const si = Math.floor(along), fa = along - si;
  const joint = fz < 0.14 || fa < 0.09;
  return { f, course: ci, stone: si, joint, bulge: Math.sin(PI * fz) * Math.sin(PI * fa) };
}

function crag(x, y, z) {
  // Blocky, bedded limestone: broad lumps, horizontal beds that stand out and cut back,
  // and finer roughness.
  const a = vnoise(x * 2.3, y * 2.3, z * 3.1);
  const bed = z * 2.2 + (vnoise(x * 0.9, y * 0.9, 77) - 0.5) * 1.6;
  const f = bed - Math.floor(bed);
  const ledge = sstep(0.0, 0.12, f) * sstep(0.5, 0.3, f) - 0.45;
  const b = vnoise(x * 6.5, y * 6.5, z * 8.0);
  return 0.075 * (a - 0.5) * 2 + 0.03 * ledge + 0.022 * (b - 0.5) * 2;
}

function bushDist(o, x, y, z) {
  const dx = x - o.x, dy = y - o.y, dz = z - o.g;
  const c = Math.cos(o.a), s = Math.sin(o.a);
  const u = (dx * c + dy * s) / (o.r * o.e), v = (-dx * s + dy * c) / o.r;
  if (o.kind === 'boulder' || o.kind === 'stone') {
    const w = (dz - o.h * 0.25) / o.h;
    const k = Math.hypot(u, v, w);
    const lump = (vnoise(x / o.r * 2.2, y / o.r * 2.2, z / o.r * 2.2 + o.seed % 97) - 0.5) * 0.35;
    return (k - 1 + lump) * Math.min(o.r * o.e, o.r, o.h) * 0.8;
  }
  const w = (dz - o.h * 0.35) / (o.h * 0.85);
  const k = Math.hypot(u, v, w);
  const amp = o.kind === 'grass' ? 0.5 : o.kind === 'gorse' ? 0.4 : 0.3;
  const fr = o.kind === 'grass' ? 9 : 5;
  const lump = (vnoise(x / o.r * fr * 0.25 * 4, y / o.r * fr, z / o.r * fr + o.seed % 89) - 0.5) * amp;
  return Math.max((k - 1 + lump) * Math.min(o.r, o.h) * 0.7, o.g - 0.05 - z);
}

// Per-tile tags: a hit's tile, so the sheet can cut the render into one piece per tile.
const PROXY = new Map();
function proxy(m, tag) {
  const k = `${m.id}|${tag}`;
  let p = PROXY.get(k);
  if (!p) { p = { mat: { ...m, tag } }; PROXY.set(k, p); }
  return p;
}
let MID = 0;
const M = (c, o) => { const m = mat(c, o); m.id = MID++; return m; };

export function tagFor(x, y, z, quayOpen = false) {
  if (z < SEA - 0.005) return 'S';
  const tx = Math.floor(x), ty = Math.floor(y);
  // The quay's top is the town's paving: past the map's edge it's left open for the backdrop's
  // paving; on the map it stays in the tile's piece, which the scene draws under the paving
  // (so no seam opens between the paving and the rock). quayOpen: always open.
  if (isQuay(tx, ty) && z > -0.03 && (quayOpen || !inMap(tx, ty))) return 'Q';
  return `${tx},${ty}`;
}

/**
 * The whole hillside as an SDF node (with { tide } for the cave's water: 0–1, glint).
 * variant: 'goat' (the Goat Path's own) or 'bilge' (seen from the Bilge, see design());
 * quayOpen: leave every quay top open for the town's paving; sea: an opaque, still sea at
 * z -40 everywhere the ground doesn't stand (tagged by tile like the ground).
 */
export function hillside({ tide = 0, glint = false, variant = 'goat', quayOpen = false, sea = false } = {}) {
  const T = terrain(variant);
  const seaM = sea ? seaMaterial(T) : null;
  const TW = XB - XA;
  const groundM = groundMaterial(T), caveM = caveMaterial(), waterM = caveWater(tide);
  const kindM = Object.fromEntries(['gorse', 'thyme', 'grass', 'shrub', 'thrift', 'fern', 'boulder', 'stone'].map((k) => [k, plantMaterial(k)]));
  const wl = SEA + 0.03 + 0.05 * Math.sin(tide * 2 * PI);
  const glintM = M('#ffd868', { tag: 'C', emit: 0.9, spec: 1, shin: 60 });
  const L0 = T.levels[0], L1 = T.levels[1], L2 = T.levels[2];
  const lv = (L, x, y) => L.m[clamp(Math.floor((y - YA) / L.size), 0, L.h - 1) * L.w + clamp(Math.floor((x - XA) / L.size), 0, L.w - 1)];

  // ground: the height field with crags; returns the distance
  const ground = (x, y, z) => {
    const g = sampleG(T.G, x, y), k = cellOf(x, y), ll = T.LL[k];
    let d = (z - g) / Math.sqrt(1 + ll * ll);
    if (d > 0.25) return 0.25;
    if (d > -0.3) {
      let w = sstep(0.7, 2.6, T.SL[k]);
      const wl = wallAt(T, k, x, y, z, T.GX[k], T.GY[k]);
      if (wl) {
        // A dry-stone retaining wall under the path's edge: flatter than the crags, each stone
        // bulging a little in its course.
        w *= 1 - 0.75 * wl.f;
        d -= wl.f * 0.016 * wl.bulge;
      }
      if (w > 0) d -= w * crag(x, y, z) * 0.9;
      else if (T.ZN[k] === Z.ROCK) d -= 0.012 * (vnoise(x * 9, y * 9, 5) - 0.5);
      else if (T.ZN[k] === Z.MARGIN) d -= 0.03 * (vnoise(x * 7, y * 7, 5) - 0.35); // rough rock at the way's edge
    }
    return d;
  };
  const objs = (x, y, z, best) => {
    const tx = Math.floor(x), ty = Math.floor(y);
    if (tx < XA || ty < YA || tx >= XB || ty >= YB) return [best, null];
    let who = null;
    for (const o of T.bins[(ty - YA) * TW + (tx - XA)]) {
      const q = Math.hypot(x - o.x, y - o.y) - o.r * 1.3;
      if (q > best || z - (o.g + o.h * 1.6) > best) continue;
      const d = bushDist(o, x, y, z);
      if (d < best) { best = d; who = o; }
    }
    return [best, who];
  };
  const full = (x, y, z) => {
    let d = ground(x, y, z), part = 'g';
    if (nearCave(x, y, z)) {
      const tn = tunnel(x, y, z);
      if (-tn > d) { d = -tn * 0.7; part = 'c'; }
      const dw = Math.max(z - wl, tn);
      if (dw < d) { d = dw; part = 'w'; }
      if (glint) {
        const dg = Math.hypot(x - (CX - 0.12), y - (CY - 0.55), z - (wl + 0.08)) - 0.05;
        if (dg < d) { d = dg; part = 'l'; }
      }
    }
    const [db, who] = objs(x, y, z, d);
    if (who) return [db, 'o', who];
    return [d, part, null];
  };
  const land = (x, y, z) => {
    if (x < XA || y < YA || x >= XB || y >= YB) return 0.5;
    let e = z - lv(L0, x, y);
    if (e > 0.2) return Math.min(e, 4);
    e = z - lv(L1, x, y);
    if (e > 0.1) return Math.min(e, 1);
    e = z - lv(L2, x, y);
    if (e > 0.05) return Math.min(e, 0.25);
    return full(x, y, z)[0] * 0.92;
  };
  const M2 = 60; // how far the sea runs on past the ground's domain
  return {
    b: sea ? [XA - M2, YA - M2, SEA - 2, XB + M2, YB + M2, T.zmax] : [XA, YA, SEA - 2, XB, YB, T.zmax],
    dist(x, y, z) {
      const d = land(x, y, z);
      return sea ? Math.min(d, z - SEA) : d;
    },
    near(x, y, z) {
      if (sea && z - SEA < land(x, y, z)) {
        const d = z - SEA;
        if (d < NEAR.d) { NEAR.d = d; NEAR.lx = x; NEAR.ly = y; NEAR.lz = z; NEAR.leaf = proxy(seaM, `${Math.floor(x)},${Math.floor(y)}`); }
        return d;
      }
      if (x < XA || y < YA || x >= XB || y >= YB) return 0.5;
      const [d, part, who] = full(x, y, z);
      if (d < NEAR.d) {
        NEAR.d = d; NEAR.lx = x; NEAR.ly = y; NEAR.lz = z;
        const inCave = part === 'c' || part === 'w' || part === 'l';
        const tag = inCave ? 'C' : tagFor(x, y, z, quayOpen);
        const m = part === 'o' ? kindM[who.kind] : part === 'c' ? caveM : part === 'w' ? waterM : part === 'l' ? glintM : groundM;
        NEAR.leaf = proxy(m, tag);
      }
      return d;
    },
  };
}

// ---- Materials ------------------------------------------------------------------------------

const C = (h) => hex(h);
// The path's earth: dusty pale ochre and limestone grit, a step darker than the rock (a
// saturated terra rossa read as a carpet, art direction).
const earth = [C('#b3a07f'), C('#a99574'), C('#9c896a')];

function groundMaterial(T) {
  return M((x, y, z, lx, ly, lz, nx, ny, nz) => {
    const k = cellOf(x, y), zone = T.ZN[k];
    const n1 = fbm(x * 3.1, y * 3.1, z * 2 + 1, 3);
    const n2 = vnoise(x * 13, y * 13, z * 9 + 2);
    // The waterline: wet dark rock, green weed, foam.
    if (z < SEA + 0.22) {
      let c = mix(C('#6a6a62'), C('#3a4a3a'), sstep(SEA + 0.22, SEA + 0.06, z));
      if (z < SEA + 0.06 && vnoise(x * 18, y * 18, z * 30) > 0.45) c = mix(c, C('#e8eee8'), 0.75);
      return c;
    }
    if (zone === Z.QUAY && nz > 0.8) return mix(C('#d8c6a4'), C('#cbb898'), n1); // under the town's paving
    if (zone === Z.QUAY) {
      // The quay's sea wall: dressed stone, wet toward the foot.
      const row = Math.floor((z + 1) * 3), off = row % 2 ? 0.25 : 0;
      const u = (x + y) * 1.6 + off, j = Math.abs((z + 1) * 3 - Math.round((z + 1) * 3)) < 0.06 || Math.abs(u - Math.round(u)) < 0.04;
      let c = mix(C('#b8ab94'), C('#a89a84'), hash3(Math.floor(u), row, 3));
      if (j) c = mix(c, C('#6a6058'), 0.6);
      return mix(c, C('#4a5448'), sstep(-0.4, -0.85, z) * 0.6);
    }
    const riser = zone === Z.STEP && nz <= 0.6 && ny > 0.55;
    const stepEdge = zone === Z.STEP && T.MK[k] < 0.45; // the flight's ragged sides: rough rock
    if ((zone === Z.PATH && nz > 0.55) || (zone === Z.STEP && !stepEdge && (nz > 0.6 || riser))) {
      const tx = Math.floor(x), ty = Math.floor(y);
      if (zone === Z.STEP && nz > 0.6) {
        // A rough tread cut in the rock: pale, worn in the middle, a few stones to a step.
        const si = Math.floor((y - ty) * 4 + 0.5), sx = x * 1.3 + hash3(si, ty, 9) * 3;
        const joint = Math.abs(sx - Math.round(sx)) < 0.035;
        let c = mix(C('#d2c9b6'), C('#c2b8a3'), hash3(Math.floor(sx), si + ty * 4, 5));
        c = mix(c, C('#dcd4c3'), 0.3 * n1 + 0.2 * sstep(0.85, 1, T.W2[k]));
        if (joint) c = mix(c, earth[2], 0.6);
        if (n2 > 0.88) c = mix(c, C('#a8a888'), 0.3);
        return c;
      }
      if (riser) {
        // The cut faces: in shade, dark rock, with grit lodged at their feet.
        const f = ((z * 4) % 1 + 1) % 1;
        const c = mix(C('#8e8270'), C('#7c705e'), hash3(Math.floor(x * 1.3 + 7), Math.floor(y * 4), 6));
        return f < 0.25 ? mix(c, earth[2], 0.5) : c;
      }
      return trodden(T, k, x, y, tx, ty, n1, n2);
    }
    if (zone === Z.SPILL && nz > 0.55) return trodden(T, k, x, y, Math.floor(x), Math.floor(y), n1, n2);
    if ((zone === Z.MARGIN || stepEdge) && nz > 0.55) {
      // Off the trodden line but still on the way: bare rock, grit and stones, a little soil.
      let c = mix(mix(C('#c4b9a4'), C('#ab9f8a'), n1), earth[2], 0.3 * sstep(0.3, 0.5, T.MK[k]));
      if (vnoise(x * 24, y * 24, 7) > 0.55) c = mix(c, C('#9a8e7c'), 0.5);
      if (fbm(x * 1.6, y * 1.6, 81, 2) > 0.58) c = mix(c, C('#8a7650'), 0.45);
      if (T.BANK[k] > 0.3) c = mix(c, C('#7a6a52'), 0.3 * T.BANK[k]);
      return c;
    }
    if (zone === Z.YARD && nz > 0.55) {
      let c = mix(C('#a08c6e'), C('#93805f'), n1);
      if (n2 > 0.7) c = mix(c, C('#7a8a4a'), 0.45);
      if (T.MK[k] < 0.7) c = mix(c, C('#b4aa96'), sstep(0.7, 0.5, T.MK[k]) * 0.5); // worn margin
      return c;
    }
    // A dry-stone retaining wall under the path's edge.
    if (nz < 0.55) {
      const wl = wallAt(T, k, x, y, z, T.GX[k], T.GY[k]);
      if (wl && wl.f > 0.35) {
        let c = mix(C('#c4b9a3'), C('#a3977f'), hash3(wl.stone, wl.course, 13));
        c = mix(c, C('#b8ae9c'), 0.4 * hash3(wl.stone, wl.course, 14));
        if (wl.joint) c = mix(C('#5a5046'), C('#6e6252'), n2);
        if (vnoise(x * 6, y * 6, z * 6 + 15) > 0.78) c = mix(c, C('#98a084'), 0.4); // lichen
        return c;
      }
    }
    // Rock.
    const sl = T.SL[k];
    let c = mix(C('#d2cab8'), C('#bab09c'), n1);
    c = mix(c, C('#c8b48a'), 0.35 * sstep(0.62, 0.8, fbm(x * 0.6, y * 0.6, z * 0.7 + 31, 2))); // iron-warm patches
    c = mix(c, C('#a4a6ae'), 0.3 * sstep(0.62, 0.8, fbm(x * 0.5 + 9, y * 0.5, z * 0.5 + 33, 2))); // grey weathering
    if (nz > 0.72) {
      // Tops and ledges: paler, lichen, pockets of soil and grass in the hollows.
      c = mix(c, C('#ddd7c8'), 0.35);
      const li = vnoise(x * 7, y * 7, 35);
      if (li > 0.72) c = mix(c, C('#a8ae8c'), 0.45);
      else if (li < 0.16) c = mix(c, C('#cfb27c'), 0.3);
      const soil = fbm(x * 1.4, y * 1.4, 37, 3) + 0.15 * sstep(0.3, 1.5, sl);
      if (soil > 0.58) c = mix(c, mix(C('#7e7448'), C('#6a7a3e'), n2), sstep(0.58, 0.66, soil) * 0.85);
    } else if (nz > 0.3) {
      // Slopes: scree, grey and ochre gravel.
      const st = vnoise(x * 22, y * 22, z * 22);
      c = mix(c, st > 0.55 ? C('#c9c1b0') : C('#9c9282'), 0.45);
      if (fbm(x * 1.2, y * 1.2, 39, 2) > 0.6) c = mix(c, C('#7c7a4a'), 0.35);
    } else {
      // Faces: darker and cooler in recesses, bedding lines, grey-green lichen, a damp streak.
      c = mix(c, C('#9a98a2'), 0.25 * sstep(0.5, 0.2, n1));
      const bed = (z * 2.2 + (vnoise(x * 0.9, y * 0.9, 77) - 0.5) * 1.6) % 1;
      if (bed > 0.02 && bed < 0.07) c = mix(c, C('#8a8478'), 0.35);
      if (n2 > 0.8) c = mix(c, C('#98a084'), 0.35);
      const streak = vnoise((x - y) * 3.3, z * 0.35, 43);
      if (streak > 0.72) c = mix(c, C('#8c8c90'), 0.3 * sstep(0.72, 0.85, streak));
    }
    return c;
  }, { tag: 'ground', spec: 0.04, shin: 10 });
}

// The trodden way's surface: packed terra rossa in changing tones, worn paler down its line,
// broken by slabs of bare limestone, patches of gravel and loose chips; two goat-worn ruts that
// follow its edges round the turns; roots and a dark damp band on the inner side under the bank;
// grit and rock where it thins out at the margins; now and then a stone laid across it.
function trodden(T, k, x, y, tx, ty, n1, n2) {
  const m = T.MK[k], w2 = T.W2[k], bank = T.BANK[k];
  const tone = fbm(x * 0.55, y * 0.55, 83, 2);
  let c = mix(mix(earth[2], earth[0], sstep(0.3, 0.55, tone)), earth[1], sstep(0.55, 0.75, tone));
  // The worn line down the middle, paler; hollows where feet have dug it out, darker.
  c = mix(c, C('#c8b998'), 0.55 * sstep(0.84, 0.97, w2) * sstep(0.35, 0.6, fbm(x * 1.1, y * 1.1, 21, 2)));
  c = mix(c, C('#8c7a5c'), sstep(0.6, 0.4, n1) * 0.3);
  // Ruts and a goat track along the way's contours.
  const wob = 0.025 * (vnoise(x * 3.5, y * 3.5, 63) - 0.5) * 2;
  if (Math.abs(w2 - 0.74 - wob) < 0.022 && vnoise(x * 1.3, y * 1.3, 65) > 0.3) c = mix(c, C('#847056'), 0.45);
  if (Math.abs(w2 - 0.9 - wob) < 0.015 && vnoise(x * 11, y * 11, 67) > 0.45) c = mix(c, C('#8a765a'), 0.5);
  // Bare limestone slabs breaking through, cracked at their edges.
  const v = voronoi(x * 2.3, y * 2.3, 0, 0.9, 7);
  if (v.id > 0.86 && fbm(x * 0.45, y * 0.45, 57, 2) > 0.5 && v.f1 < 0.3 + (v.id - 0.8) * 0.8) {
    c = mix(c, mix(C('#c6bdaa'), C('#b0a690'), clamp(v.id * 3 - 2.4 + n1 * 0.4, 0, 1)), 0.75 * sstep(0.3 + (v.id - 0.8) * 0.8, 0.15, v.f1));
    if (v.f2 - v.f1 < 0.06) c = mix(c, C('#7a6c5a'), 0.5);
  }
  // Gravel and loose chips.
  const gr = fbm(x * 0.9, y * 0.9, 59, 2);
  if (gr > 0.66 && vnoise(x * 30, y * 30, 61) > 0.5) c = mix(c, vnoise(x * 17, y * 17, 9) > 0.5 ? C('#b8ad9a') : C('#9a8e7c'), 0.5);
  else if (n2 > 0.92) c = mix(c, C('#c4b8a2'), 0.4);
  // The inner side: damp, darker earth, roots across it from the scrub.
  if (bank > 0) {
    c = mix(c, C('#76664e'), 0.5 * bank * sstep(0.95, 0.6, m));
    const root = Math.abs(Math.sin(x * 7.3 + y * 5.1 + 3 * fbm(x * 2, y * 2, 87, 2))) < 0.05 && fbm(x * 1.7, y * 1.7, 89, 2) > 0.56;
    if (root && m < 0.85) c = mix(c, C('#5e4a36'), 0.75);
  }
  // Thinning out to grit and rock at the edges.
  if (m < 0.62) {
    const grit = vnoise(x * 26, y * 26, 7) > 0.5 ? C('#b8ad9a') : C('#9a8e7c');
    c = mix(c, grit, sstep(0.62, 0.5, m) * (0.35 + 0.35 * vnoise(x * 6, y * 6, 23)));
  }
  // A stone laid across the way.
  if (T.ZN[k] === Z.PATH) {
    const b = barAt(x, y, tx, ty);
    if (b > 0.3) c = mix(C('#ada08a'), C('#988b76'), hash3(Math.floor(x * 3), Math.floor(y * 3), 91));
  }
  return c;
}

function plantMaterial(kind) {
  if (kind === 'boulder' || kind === 'stone') {
    return M((x, y, z, lx, ly, lz, nx, ny, nz) => {
      let c = mix(C('#cdc5b2'), C('#b0a690'), fbm(x * 9, y * 9, z * 9, 2));
      if (nz > 0.6 && vnoise(x * 14, y * 14, z * 14) > 0.7) c = mix(c, C('#a4ac84'), 0.5);
      return c;
    }, { tag: 'ground', spec: 0.05, shin: 10 });
  }
  const P = {
    gorse: ['#3a6430', '#4e7a34', '#f0c830', 0.8],
    thyme: ['#7a8c6c', '#8c9a78', '#b088b8', 0.8],
    grass: ['#8a9448', '#a4a85a', '#d8d08a', 0.9],
    shrub: ['#3e5430', '#56683a', '#a06040', 0.95],
    thrift: ['#6c8458', '#7c9062', '#e890b0', 0.62],
    fern: ['#4c7a34', '#6a9a40', '#88b450', 0.95],
  }[kind];
  return M((x, y, z) => {
    const n = vnoise(x * 34, y * 34, z * 34), c2 = vnoise(x * 6, y * 6, z * 6);
    if (vnoise(x * 24 + 3, y * 24, z * 24) > P[3]) return C(P[2]);
    return mix(C(P[0]), C(P[1]), clamp(n * 0.7 + c2 * 0.5, 0, 1));
  }, { tag: 'leaf', spec: 0.08, shin: 12 });
}

// The still sea for a backdrop (hillside({ sea: true })): deep blue-green, long low swells,
// paler and foamy where it shallows against the rock.
function seaMaterial(T) {
  return M((x, y) => {
    let c = mix(C('#2f6c7e'), C('#3a7c8e'), vnoise(x * 0.8 + y * 0.3, y * 2.2, 93));
    if (vnoise(x * 6, y * 14, 95) > 0.78) c = mix(c, C('#7fb2be'), 0.35); // glints on the swells
    const inside = x >= XA && y >= YA && x < XB && y < YB;
    if (inside) {
      const g = sampleG(T.G, x, y);
      const sh = sstep(SEA - 0.9, SEA - 0.05, g);
      c = mix(c, C('#4a96a0'), 0.5 * sh);
      if (g > SEA - 0.12 && vnoise(x * 16, y * 16, 97) > 0.4) c = mix(c, C('#e6eeea'), 0.7);
    }
    return c;
  }, { tag: 'sea', spec: 0.25, shin: 30 });
}

function caveMaterial() {
  return M((x, y, z) => {
    const q = clamp((CY - y) / 0.6, 0, 1);
    let c = mix(C('#5a5a5e'), C('#0e1218'), Math.min(1, 0.25 + q));
    if (z < SEA + 0.15) c = mix(c, C('#1c2a22'), 0.6);
    return c;
  }, { tag: 'C', spec: 0.15, shin: 16 });
}

function caveWater(t) {
  const front = CY + 0.05 - 1.0 * t;
  return M((x, y) => {
    const q = clamp((CY - y) / 0.8, 0, 1);
    let c = mix(C('#2e6c78'), C('#081016'), Math.min(1, q * 1.15));
    const n = vnoise(x * 9, y * 9 + t * 3, 61);
    c = mix(c, C('#4a8a94'), (1 - q) * sstep(0.6, 0.8, n) * 0.5);
    const fl = Math.abs(y - front - (n - 0.5) * 0.08);
    let foam = y > front - 0.05 ? sstep(0.05, 0.015, fl) : 0;
    if (y > front) foam = Math.max(foam, sstep(0.72, 0.9, n) * 0.7);
    return mix(c, mix(C('#e8f0ec'), C('#58646a'), q), foam * 0.9);
  }, { tag: 'C', spec: 0.9, shin: 40 });
}
