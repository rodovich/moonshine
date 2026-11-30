// The town kit: modular pieces for Tessel's streets, used by every surface map
// from Act 2 on. Floors are heightfields cut to the tile's diamond (see
// ground.mjs); wall faces are column pieces (see arch.mjs); everything else is
// a prop with its origin at its footprint's center on its base.

import { box, boxAt, union, subtract, move, place, cylinder, sphere, capsule, custom, intersect, frustum, ellipsoid, torus, roundCone, smooth, solid } from '../lib/sdf.mjs';
import { mat, hex, mix } from '../lib/render.mjs';
import { plaster, limestone, wood, iron, terracotta, leaf, brass, bronze, fbm, vnoise, glass, paintedWood, tint } from './materials.mjs';
import { hash3, rng } from '../lib/noise.mjs';
import { heightfield, sstep, deck } from './ground.mjs';
import { COLORS, windowFeature, doorFeature, onFace, wallColumn, stairFlight, geraniumBox } from './arch.mjs';

const PI = Math.PI;
const m = (c, o = {}) => mat(c, { tag: 'prop', ...o });

/** The plasters (the SNES `buildings` swaps) and the shutters each one wears. */
export const PLASTERS = {
  white: { wall: '#ece6d8', shutters: COLORS.cobalt },
  ochre: { wall: '#e8bc78', shutters: COLORS.sage },
  rose: { wall: '#e8b0a0', shutters: COLORS.sage },
  sky: { wall: '#cfdfe2', shutters: '#8a5a34' },
  sage: { wall: '#e8eadc', shutters: COLORS.sage },
};

/**
 * Each plaster's second house: the same family a shade off (older lime, a warmer or cooler wash),
 * dressed in stone with square-headed openings, so a long block reads as several houses side by
 * side. Frames `…_<plaster>2_…`; house() alternates them by unit. Painted dressings (`trim`) on the
 * first, stone on the second.
 */
export const PLASTERS2 = {
  white: { wall: '#ebe2cf', shutters: '#2f6a8c', trim: '#dccbaa' },
  ochre: { wall: '#e2b47a', shutters: '#3e6a50', trim: '#ead8b8' },
  rose: { wall: '#e6a998', shutters: '#5e7e58', trim: '#e6d6ba' },
  sky: { wall: '#c9d9dc', shutters: '#6e4a30', trim: '#e2d6bc' },
  sage: { wall: '#e1e6d2', shutters: '#2f5a44', trim: '#dccbaa' },
};
export const TRIM1 = { white: '#f6f2e8', ochre: '#f4ecdc', rose: '#f4ece0', sky: '#f4f0e6', sage: '#f2f0e4' };

// ---------------------------------------------------------------------------
// Floors

/**
 * Limestone flagstones: rectangular slabs in courses, a 2×2 macro (q = 'nw'…'se').
 * variant: '' | 'b' (the second slab layout) | 'shade' (under arches and in doorways) | 'crack'.
 */
export function flagstones({ q = 'nw', variant = '', base = '#dcc8a6' } = {}) {
  const ox = q[1] === 'e' ? 1 : 0, oy = q[0] === 's' ? 1 : 0;
  const alt = variant === 'b';
  const c = hex(base), joint = hex('#9c8a72');
  const slab = (x, y) => {
    const X = x + 0.5 + ox, Y = y + 0.5 + oy; // macro coords in [0, 2)
    const rows = alt ? 3 : 4, rh = 2 / rows;
    const row = Math.floor(Y / rh);
    const lens = alt ? [0.7, 0.6, 0.7] : [0.5, 0.75, 0.75];
    let sx = (X + row * 0.37 + (alt ? 0.2 : 0)) % 2, col = 0, acc = 0;
    while (sx > acc + lens[col % lens.length] && acc < 2) { acc += lens[col % lens.length]; col++; }
    const L = lens[col % lens.length];
    const fx = (sx - acc) / L, fy = (Y - row * rh) / rh;
    const ex = Math.min(fx, 1 - fx) * L, ey = Math.min(fy, 1 - fy) * rh;
    return { e: Math.min(ex, ey), id: hash3(col, row, alt ? 7 : 3) };
  };
  const crack = (x, y) => (variant === 'crack' ? Math.abs(y + 0.15 * Math.sin(x * 8) - x * 0.4 - 0.05) : 1);
  const f = (x, y) => {
    const s = slab(x, y);
    let h = -0.02 + sstep(0.0, 0.03, s.e) * 0.02 + (s.id - 0.5) * 0.006;
    if (crack(x, y) < 0.012) h -= 0.006;
    return h;
  };
  const shade = variant === 'shade' ? 0.72 : 1;
  const mt = mat((x, y) => {
    const s = slab(x, y);
    const n = fbm((x + 0.5 + ox) * 5, (y + 0.5 + oy) * 5, 4, 3, 10);
    let col = c.map((v, i) => v * (0.9 + n * 0.14 + (s.id - 0.5) * 0.1) * shade * (i === 2 ? 0.98 : 1));
    col = mix(joint.map((v) => v * shade), col, sstep(0.0, 0.025, s.e));
    if (crack(x, y) < 0.008) col = mix(col, joint, 0.7);
    return col;
  }, { tag: 'floor', spec: 0.06, shin: 10 });
  return heightfield(f, mt);
}

/** Packed earth and grit (the school yard, the goat path). */
export function yard({ seed = 0, base = '#c8a878' } = {}) {
  const c = hex(base);
  const f = (x, y) => -0.015 + (fbm((x + 0.5) * 6, (y + 0.5) * 6, seed, 3, 6) - 0.5) * 0.02;
  const mt = mat((x, y) => {
    const n = fbm((x + 0.5) * 4, (y + 0.5) * 4, seed + 2, 3, 4);
    const grit = hash3(Math.floor((x + 0.5) * 60), Math.floor((y + 0.5) * 60), seed) > 0.93 ? 0.85 : 1;
    return c.map((v) => v * (0.88 + n * 0.2) * grit);
  }, { tag: 'floor', spec: 0.02 });
  return heightfield(f, mt);
}

/** Canal water at its surface (z = 0), animated by phase t. Seen from above: dark, green-teal, with sky glints. */
/**
 * Canal and harbor water (a floor tile; t is the animation phase). edge: null, or the side a quay
 * wall stands on ('n', 'w'): the water darkens in the wall's shadow and carries a broken, wavering
 * pale reflection of the stone along it.
 */
export function water({ t = 0, edge = null, px = 0, py = 0 } = {}) {
  // (px, py): which tile of a 4×4 block this is; the glint patches are laid over the whole block.
  const f = (x, y) => (vnoise((x + 0.5) * 3 + t * 2, (y + 0.5) * 3, t * 3, 3) - 0.5) * 0.02 + (vnoise((x + 0.5) * 9, (y + 0.5) * 9 - t * 3, 1, 9) - 0.5) * 0.008;
  const mt = mat((x, y) => {
    const n = vnoise((x + 0.5) * 4 + t, (y + 0.5) * 4, 7, 4);
    let c = mix(hex('#1e4a52'), hex('#3a7a80'), n * 0.6);
    // Ripple glints, gathered in a few drifting patches with calm water between (an even field of
    // them read as static). The patch noise repeats every 4 tiles, so a patch spans several.
    const patch = vnoise((x + 0.5 + px) * 0.75 + t * 0.75, (y + 0.5 + py) * 0.75, 9, 3);
    const r = vnoise((x + 0.5) * 10 + t * 3, (y + 0.5) * 24 - t * 2, 3, 10);
    if (patch > 0.62 && r > 0.84) c = mix(c, hex('#cfe6e6'), Math.min(1, (r - 0.84) * 7));
    if (edge) {
      const d = edge === 'n' ? y + 0.5 : x + 0.5; // distance from the wall
      const u = edge === 'n' ? x : y;
      c = mix(hex('#10262c'), c, Math.min(1, 0.35 + d * 1.1)); // the wall's shadow on the water
      const band = 0.16 + 0.05 * Math.sin((u + 0.5) * Math.PI * 4 + t * Math.PI * 2);
      if (d < band && vnoise((u + 0.5) * 14 + t * 4, 2, 5, 14) > 0.35) c = mix(c, hex('#a89c84'), 0.55); // the stone's reflection
    }
    return c;
  }, { tag: 'floor', spec: 1.4, shin: 80 });
  return heightfield(f, mt);
}

// ---------------------------------------------------------------------------
// Walls: extra facade kinds (balcony, shopfront, archway)

/** A small iron balcony on an upper-storey window: a slab and railing. */
export function balconyFeature({ z0 = 0.75 } = {}) {
  const w = windowFeature({ color: COLORS.cobalt, z0: z0 + 0.05, z1: z0 + 1.6, w: 0.55, sill: false });
  const ir = iron('#2e2e3a', { tag: 'wall' });
  const parts = [...w.parts, boxAt(-0.48, -0.02, z0 - 0.08, 0.48, 0.38, z0, limestone('#d8c8a8', { tag: 'wall' }), 0.02)];
  for (let i = 0; i <= 8; i++) parts.push(capsule([-0.44 + i * 0.11, 0.34, z0], [-0.44 + i * 0.11, 0.34, z0 + 0.5], 0.008, ir));
  parts.push(capsule([-0.46, 0.34, z0 + 0.5], [0.46, 0.34, z0 + 0.5], 0.015, ir), capsule([-0.46, 0.02, z0 + 0.5], [-0.46, 0.34, z0 + 0.5], 0.015, ir), capsule([0.46, 0.02, z0 + 0.5], [0.46, 0.34, z0 + 0.5], 0.015, ir));
  return { cut: w.cut, parts };
}

/** A shopfront: a wide window with a painted frame and a stall board under it. */
export function shopFeature({ color = COLORS.cobalt } = {}) {
  const cut = boxAt(-0.42, -0.14, 0.6, 0.42, 0.1, 1.9, null);
  const frameM = mat(color, { tag: 'wall', spec: 0.15 });
  const glassM = mat((x, y, z) => mix(hex('#2a3048'), hex('#6c88a8'), Math.max(0, Math.min(1, (z - 0.6) / 1.3)) * 0.6), { tag: 'glass', spec: 1.2, shin: 60 });
  const parts = [
    boxAt(-0.42, -0.14, 0.6, 0.42, -0.1, 1.9, glassM),
    boxAt(-0.46, -0.02, 0.56, 0.46, 0.04, 0.62, frameM, 0.01), boxAt(-0.46, -0.02, 1.88, 0.46, 0.04, 1.96, frameM, 0.01),
    boxAt(-0.46, -0.02, 0.56, -0.4, 0.04, 1.96, frameM, 0.01), boxAt(0.4, -0.02, 0.56, 0.46, 0.04, 1.96, frameM, 0.01),
    boxAt(-0.01, -0.12, 0.62, 0.01, -0.1, 1.88, frameM),
    boxAt(-0.46, 0.0, 0.0, 0.46, 0.08, 0.56, frameM, 0.01), // stall board
  ];
  return { cut, parts };
}

/** An open archway through the wall: a round-headed opening into shade. */
export function archFeature({ w = 0.9, z1 = 2.2 } = {}) {
  // A deep arch into the arcade: the opening runs most of the way through the column, its far end
  // closed by the arcade's back wall in shadow, darkening toward the floor (a lit plaster wall seen
  // straight through read as a blank white hole).
  const r = w / 2, back = -0.42;
  const cut = union(boxAt(-r, back, -0.1, r, 0.2, z1 - r, null), place(cylinder(r, back, 0.2, null), { at: [0, 0, z1 - r], rx: PI / 2 }));
  const dark = mat((x, y, z) => mix(hex('#1e1a26'), hex('#4a4250'), Math.max(0, Math.min(1, z / z1)) * 0.6), { tag: 'wall', spec: 0 });
  return { cut, parts: [boxAt(-r, back - 0.02, -0.02, r, back + 0.01, z1, dark)] };
}

/** A cast-iron drainpipe down the face from a hopper at the eaves, held by brackets; h is the piece's height. */
export function pipeFeature({ h = 2.4, top = true } = {}) {
  const ir = iron('#4a4a52');
  const x = 0.36, y = 0.07;
  const parts = [move(cylinder(0.035, 0, h, ir, 0.01), x, y, 0)];
  for (const z of [0.5, 1.4, 2.2].filter((z) => z < h - 0.1)) parts.push(boxAt(x - 0.05, 0, z, x + 0.05, y + 0.04, z + 0.04, ir));
  if (top) parts.push(move(frustum(0.05, 0.09, h - 0.22, h - 0.05, ir, 0.01), x, y, 0));
  // A dark rain streak down the plaster beside it.
  parts.push(boxAt(x - 0.12, -0.002, 0.2, x - 0.05, 0.004, h - 0.3, mat('#a8a090', { tag: 'wall', spec: 0 })));
  return { cut: boxAt(9, 9, 9, 9.01, 9.01, 9.01, null), parts };
}

/** A blind bay: a shallow arched recess with a plain sill, where a window was walled up. */
export function blindFeature({ w = 0.62, z0 = 0.95, z1 = 2.05 } = {}) {
  const r = w / 2;
  const cut = union(boxAt(-r, -0.05, z0, r, 0.2, z1 - r, null), place(cylinder(r, -0.05, 0.2, null), { at: [0, 0, z1 - r], rx: PI / 2 }));
  return { cut, parts: [boxAt(-r - 0.05, -0.05, z0 - 0.06, r + 0.05, 0.06, z0, limestone('#e0d0b4', { tag: 'wall' }), 0.01)] };
}

// ---------------------------------------------------------------------------
// Town facades: the walls of the town kit's houses. (arch.mjs's facade() stays as the court uses it.)
// Every storey has a string course at its top (the cornice of the top storey), openings sit deep in
// the wall in dressed surrounds with sills on corbels, and the plinth and course run round the
// south-east corner, so faces tile side by side and stack, and a corner column closes.

/** The string course at the top of every storey: a fascia `p` proud under a fillet `p2` proud, `h` tall. */
export const BAND = { p: 0.03, p2: 0.05, h: 0.11 };

const trimMat = (c) => limestone(c, { tag: 'wall' });

/**
 * Keep a run standing proud of a face within its column's screen strip (a south face's 32 px left
 * of the anchor, an east face's 32 px right): mitred ends at 45° in plan. A course poking past it
 * was drawn over the neighbor's hipped eave, which the engine draws first.
 */
export function colClip(node, face) {
  const k = Math.SQRT1_2;
  const half = custom((x, y) => (face === 's' ? Math.max(-1 - (x - y), (x - y)) : Math.max(-(x - y), (x - y) - 1)) * k, [-2, -2, -10, 2, 2, 10], null);
  return intersect(node, half);
}

/** An opening's outline as a solid: round-headed ('arch') or square, w wide from z0 to z1, from y0 to y1 through the face. */
function hole(w, z0, z1, y0, y1, head = 'arch', m = null) {
  if (head !== 'arch') return boxAt(-w / 2, y0, z0, w / 2, y1, z1, m);
  const r = w / 2;
  return union(boxAt(-r, y0, z0, r, y1, z1 - r, m), place(cylinder(r, y0, y1, m), { at: [0, 0, z1 - r], rx: -PI / 2 }));
}

/** A flat frame t wide round an opening, standing `proud` off the face. */
function surround(w, z0, z1, head, t, proud, m) {
  const outer = head === 'arch' ? hole(w + 2 * t, z0, z1 + t, -0.01, proud, 'arch') : boxAt(-w / 2 - t, -0.01, z0, w / 2 + t, proud, z1 + t);
  return solid(subtract(outer, hole(w, z0 - 1, z1, -1, 1, head)), m);
}

/** A shutter leaf centered at the origin, w × h, in the plane y = 0: louvres in a frame. */
function shutterLeaf(w, h, color) {
  const c = hex(color);
  const slats = mat((x, y, z, lx, ly, lz) => {
    const s = ((lz + 10) * 26) % 1;
    const k = s < 0.3 ? 0.68 : 1 - (s - 0.3) * 0.2;
    return [c[0] * k, c[1] * k, c[2] * k];
  }, { tag: 'wall', spec: 0.15, shin: 14 });
  const fm = mat(color, { tag: 'wall', spec: 0.15, shin: 14 });
  const t = 0.028;
  return union(
    solid(box(w / 2 - t, 0.01, h / 2 - t, slats), slats),
    boxAt(-w / 2, -0.016, -h / 2, -w / 2 + t, 0.016, h / 2, fm), boxAt(w / 2 - t, -0.016, -h / 2, w / 2, 0.016, h / 2, fm),
    boxAt(-w / 2, -0.016, -h / 2, w / 2, 0.016, -h / 2 + t, fm), boxAt(-w / 2, -0.016, h / 2 - t, w / 2, 0.016, h / 2, fm),
    boxAt(-w / 2, -0.016, -0.014, w / 2, 0.016, 0.014, fm),
  );
}

/**
 * A town window: deep in the wall (glass 0.2 back), in a dressed surround with a keystone (round
 * head) or a stone lintel (square head), a sill on two corbels, louvred shutters folded open against
 * the wall or closed in the reveal, an optional box of geraniums. `sill` (for the wall's stain): the
 * sill's span and height.
 */
export function townWindow({ color = COLORS.cobalt, z0 = 0.95, z1 = 2.0, w = 0.44, closed = false, flowerBox = false, head = 'arch', trim = '#f4f0e6', sill = true, plain = false } = {}) {
  const D = plain ? 0.17 : 0.2, tm = trimMat(trim);
  const cut = hole(w, z0, z1, -D, 0.3, head);
  const parts = [intersect(boxAt(-w / 2, -D - 0.01, z0, w / 2, -D + 0.03, z1, glass({ z0, h: z1 - z0 })), hole(w, z0, z1, -1, 1, head))];
  const fm = paintedWood('#ece8dc', { tag: 'wall' });
  const gy0 = -D + 0.03, gy1 = -D + 0.05;
  const zs = head === 'arch' ? z1 - w / 2 : z0 + (z1 - z0) * 0.62;
  parts.push(intersect(boxAt(-0.012, gy0, z0, 0.012, gy1, z1, fm), hole(w, z0, z1, -1, 1, head)));
  parts.push(boxAt(-w / 2, gy0, zs - 0.012, w / 2, gy1, zs + 0.012, fm));
  if (plain) { /* a plain reveal in the plaster */ } else if (head === 'arch') {
    parts.push(surround(w, z0, z1, 'arch', 0.055, 0.025, tm));
    parts.push(boxAt(-0.042, -0.01, z1 - 0.02, 0.042, 0.048, z1 + 0.09, tm, 0.006)); // keystone
  } else {
    parts.push(surround(w, z0, z1, 'square', 0.05, 0.022, tm));
    parts.push(boxAt(-w / 2 - 0.09, -0.01, z1 + 0.01, w / 2 + 0.09, 0.05, z1 + 0.13, tm, 0.008)); // lintel
  }
  if (sill && plain) parts.push(boxAt(-w / 2 - 0.04, -D + 0.02, z0 - 0.05, w / 2 + 0.04, 0.06, z0, tm, 0.01));
  else if (sill) {
    parts.push(boxAt(-w / 2 - 0.08, -D + 0.02, z0 - 0.065, w / 2 + 0.08, 0.1, z0, tm, 0.01));
    for (const s of [-1, 1]) parts.push(boxAt(s * (w / 2 - 0.01) - 0.028, -0.01, z0 - 0.17, s * (w / 2 - 0.01) + 0.028, 0.075, z0 - 0.06, tm, 0.008));
  }
  if (closed) {
    const lh = z1 - z0 - 0.01;
    for (const s of [-1, 1]) parts.push(intersect(move(shutterLeaf(w / 2 - 0.004, lh, color), s * (w / 4), -0.06, z0 + lh / 2 + 0.005), hole(w, z0, z1, -1, 1, head)));
  } else {
    const lw = w / 2 - 0.01, lh = (head === 'arch' ? z1 - w / 4 : z1) - z0;
    const t = plain ? 0 : head === 'arch' ? 0.055 : 0.05;
    for (const s of [-1, 1]) parts.push(move(shutterLeaf(lw, lh, color), s * (w / 2 + t + lw / 2 + 0.006), 0.03, z0 + lh / 2));
  }
  if (flowerBox) parts.push(move(geraniumBox(w + 0.14), 0, 0.15, z0 + 0.0));
  return { cut, parts, sill: sill ? { u0: -w / 2 - 0.06, u1: w / 2 + 0.06, z: z0 - 0.17 } : null };
}

/**
 * A town door: planked, deep in a stone surround, under a fanlight with iron bars (round head: a
 * keystone and imposts; square head: a hood on corbels), on a step set with three moon-eyes.
 */
export function townDoor({ color = COLORS.cobalt, w = 0.6, z1 = 2.12, head = 'arch', trim = '#f4f0e6', plain = false } = {}) {
  const D = plain ? 0.18 : 0.22, tm = trimMat(trim);
  const cut = hole(w, 0, z1, -D, 0.3, head);
  const c = hex(color);
  const plank = mat((x, y, z, lx, ly, lz) => {
    const p = ((lx + 1) * 9) % 1;
    const g = vnoise(lx * 40, lz * 3, 0.5);
    const k = (p < 0.08 ? 0.7 : 1) * (0.92 + g * 0.12);
    return [c[0] * k, c[1] * k, c[2] * k];
  }, { tag: 'wall', spec: 0.12, shin: 12 });
  const pw = paintedWood(color, { tag: 'wall' });
  const zs = head === 'arch' ? z1 - w / 2 : z1 - 0.3;
  const parts = [solid(boxAt(-w / 2, -D + 0.01, 0.02, w / 2, -D + 0.07, zs, plank), plank)];
  // Two raised panels' rails and the fanlight above, its glass behind iron bars.
  parts.push(boxAt(-w / 2, -D + 0.07, zs - 0.07, w / 2, -D + 0.085, zs, pw), boxAt(-w / 2, -D + 0.07, 0.02, w / 2, -D + 0.085, 0.16, pw));
  parts.push(intersect(boxAt(-w / 2, -D - 0.01, zs, w / 2, -D + 0.03, z1, glass({ z0: zs, h: z1 - zs })), hole(w, 0, z1, -1, 1, head)));
  const ir = iron('#2a2a36');
  if (head === 'arch') for (let i = 1; i < 6; i++) { const a = (i / 6) * PI; parts.push(capsule([0, -D + 0.04, zs], [Math.cos(a) * w / 2, -D + 0.04, zs + Math.sin(a) * w / 2], 0.009, ir)); }
  else for (const ux of [-w / 6, w / 6]) parts.push(capsule([ux, -D + 0.04, zs], [ux, -D + 0.04, z1], 0.009, ir));
  parts.push(place(torus(0.03, 0.007, iron()), { at: [w * 0.25, -D + 0.09, 1.0], rx: PI / 2 }));
  if (plain) { /* the door in a plain reveal */ } else if (head === 'arch') {
    parts.push(surround(w, 0.07, z1, 'arch', 0.08, 0.03, tm));
    parts.push(boxAt(-w / 2 - 0.1, -0.01, zs - 0.07, -w / 2, 0.045, zs, tm, 0.006), boxAt(w / 2, -0.01, zs - 0.07, w / 2 + 0.1, 0.045, zs, tm, 0.006));
    parts.push(boxAt(-0.05, -0.01, z1 - 0.03, 0.05, 0.055, z1 + 0.12, tm, 0.006));
  } else {
    parts.push(surround(w, 0.07, z1, 'square', 0.07, 0.028, tm));
    parts.push(boxAt(-w / 2 - 0.14, -0.01, z1 + 0.07, w / 2 + 0.14, 0.12, z1 + 0.14, tm, 0.01));
    for (const s of [-1, 1]) parts.push(boxAt(s * (w / 2 + 0.08) - 0.03, -0.01, z1 - 0.1, s * (w / 2 + 0.08) + 0.03, 0.09, z1 + 0.07, tm, 0.008));
  }
  // The doorstep with its three moon-eyes (blue glass studs), as on every Tessel doorstep.
  parts.push(boxAt(-w / 2 - 0.06, -D, 0, w / 2 + 0.06, 0.14, 0.07, limestone('#d8c8a8', { tag: 'wall' }), 0.015));
  const moonEye = mat('#5aa8e8', { tag: 'wall', spec: 1.0, shin: 50, emit: 0.25 });
  for (const ux of [-0.16, 0, 0.16]) parts.push(move(sphere(0.026, moonEye), ux * (w / 0.62), 0.05, 0.065));
  return { cut, parts };
}

/** A shopfront in the town's dress: the wide window and stall board, a painted fascia for the name, stone pilasters. */
export function townShop({ color = COLORS.cobalt, trim = '#f4f0e6', plain = false } = {}) {
  const f = shopFeature({ color });
  const tm = trimMat(trim);
  const parts = [...f.parts];
  parts.push(boxAt(-0.46, -0.01, 1.98, 0.46, 0.06, 2.2, paintedWood(color, { tag: 'wall' }), 0.01));
  parts.push(boxAt(-0.34, 0.06, 2.05, 0.34, 0.066, 2.13, mat('#efe2c4', { tag: 'wall', spec: 0.1 })));
  if (!plain) parts.push(boxAt(-0.5, -0.01, 0, -0.44, 0.035, 2.2, tm), boxAt(0.44, -0.01, 0, 0.5, 0.035, 2.2, tm));
  return { cut: f.cut, parts };
}

/** The archway in a ring of voussoirs springing from imposts. */
export function townArch({ trim = '#e4d6bc' } = {}) {
  const f = archFeature();
  const w = 0.9, z1 = 2.2, zc = z1 - w / 2;
  const c = hex(trim), j = hex('#9a8a72');
  const vous = mat((x, y, z, lx, ly, lz) => {
    const a = Math.atan2(lz - zc, lx);
    const joint = lz > zc && ((a / PI) * 9 + 20) % 1 < 0.07;
    const n = fbm(lx * 9, lz * 9, ly * 9 + 3, 3);
    return joint ? j : tint(c, 0.9 + n * 0.16);
  }, { tag: 'wall', spec: 0.04, shin: 8 });
  const parts = [...f.parts, surround(w, 0, z1, 'arch', 0.09, 0.025, vous)];
  for (const s of [-1, 1]) parts.push(boxAt(s > 0 ? w / 2 - 0.01 : -w / 2 - 0.12, -0.01, zc - 0.08, s > 0 ? w / 2 + 0.12 : -w / 2 + 0.01, 0.045, zc, trimMat(trim), 0.006));
  return { cut: f.cut, parts };
}

/** An upper storey's balcony: a french window, a moulded slab on two consoles, an iron railing, a pot of geraniums. */
export function townBalcony({ color = COLORS.cobalt, trim = '#f4f0e6', head = 'arch', plain = false } = {}) {
  const z0 = 0.72;
  const win = townWindow({ color, z0: z0 + 0.02, z1: head === 'arch' ? 2.0 : 1.95, w: 0.5, head, trim, sill: false, plain });
  const tm = trimMat(trim);
  const ir = iron('#2e2e3a', { tag: 'wall' });
  const parts = [...win.parts];
  parts.push(boxAt(-0.47, -0.02, z0 - 0.06, 0.47, 0.4, z0, tm, 0.012), boxAt(-0.45, -0.02, z0 - 0.11, 0.45, 0.37, z0 - 0.06, tm, 0.012));
  for (const s of plain ? [] : [-1, 1]) {
    parts.push(boxAt(s * 0.33 - 0.035, -0.01, z0 - 0.34, s * 0.33 + 0.035, 0.1, z0 - 0.1, tm, 0.01));
    parts.push(boxAt(s * 0.33 - 0.035, -0.01, z0 - 0.22, s * 0.33 + 0.035, 0.24, z0 - 0.1, tm, 0.01));
  }
  for (let i = 0; i <= 8; i++) parts.push(capsule([-0.43 + i * 0.1075, 0.35, z0], [-0.43 + i * 0.1075, 0.35, z0 + 0.5], 0.008, ir));
  parts.push(capsule([-0.45, 0.35, z0 + 0.52], [0.45, 0.35, z0 + 0.52], 0.016, ir), capsule([-0.45, 0.35, z0 + 0.12], [0.45, 0.35, z0 + 0.12], 0.009, ir));
  parts.push(capsule([-0.45, 0.02, z0 + 0.52], [-0.45, 0.35, z0 + 0.52], 0.016, ir), capsule([0.45, 0.02, z0 + 0.52], [0.45, 0.35, z0 + 0.52], 0.016, ir));
  // A pot of geraniums at one end.
  const tc = terracotta('#b8603a', { tag: 'wall' });
  parts.push(move(frustum(0.07, 0.085, 0, 0.14, tc, 0.01), 0.3, 0.2, z0));
  const lf = leaf(COLORS.leaf, { tag: 'wall' });
  const R = rng(17);
  for (let i = 0; i < 9; i++) parts.push(move(sphere(0.045 + R() * 0.015, i % 3 ? lf : mat(COLORS.bloomRed, { tag: 'wall', spec: 0.1 })), 0.3 + (R() - 0.5) * 0.14, 0.2 + (R() - 0.5) * 0.12, z0 + 0.17 + R() * 0.1));
  return { cut: win.cut, parts };
}

/** A walled-up window: a shallow recess in its surround, with its sill. */
export function townBlind({ z0 = 0.95, z1 = 2.0, w = 0.48, head = 'arch', trim = '#f4f0e6', plain = false } = {}) {
  const tm = trimMat(trim);
  const parts = [boxAt(-w / 2 - 0.07, -0.04, z0 - 0.06, w / 2 + 0.07, 0.08, z0, tm, 0.01)];
  if (plain) return { cut: hole(w, z0, z1, -0.05, 0.3, head), parts, sill: { u0: -w / 2 - 0.05, u1: w / 2 + 0.05, z: z0 - 0.06 } };
  parts.push(surround(w, z0, z1, head, 0.05, 0.02, tm));
  if (head === 'arch') parts.push(boxAt(-0.04, -0.01, z1 - 0.02, 0.04, 0.045, z1 + 0.08, tm, 0.006));
  else parts.push(boxAt(-w / 2 - 0.08, -0.01, z1 + 0.01, w / 2 + 0.08, 0.045, z1 + 0.12, tm, 0.008));
  return { cut: hole(w, z0, z1, -0.05, 0.3, head), parts, sill: { u0: -w / 2 - 0.05, u1: w / 2 + 0.05, z: z0 - 0.06 } };
}

/**
 * Fallen plaster: an irregular patch where the render has come away to show the rubble stone
 * behind it, a little recessed, its edge a lip of broken plaster. Centered at (u, zc), about r across.
 */
export function patchFeature({ u = 0.08, zc = 1.1, r = 0.26, seed = 3, face = 's' } = {}) {
  const blob = (x, z) => Math.hypot((x - u) / 1.25, z - zc) - r * (0.8 + 0.45 * vnoise(x * 6 + seed, z * 6, seed * 1.7));
  const cut = custom((x, y, z) => Math.max(blob(x, z) * 0.6, -0.022 - y), [u - r * 2, -0.03, zc - r * 1.6, u + r * 2, 0.3, zc + r * 1.6], null);
  const mortar = hex('#cbbd9f');
  const stones = [hex('#b9a582'), hex('#a8936f'), hex('#c4b08c'), hex('#9e8b6c')];
  const rubble = mat((x, y, z) => {
    const uu = face === 's' ? x : -y;
    const row = Math.floor((z + 10) * 9), off = (row % 2) * 0.37;
    const col = Math.floor((uu + 10) * 6 + off);
    const fu = ((uu + 10) * 6 + off) % 1, fz = ((z + 10) * 9) % 1;
    if (Math.min(fu, 1 - fu) < 0.08 || Math.min(fz, 1 - fz) < 0.1) return mortar;
    const s = stones[Math.floor(hash3(col, row, seed) * stones.length)];
    return tint(s, 0.9 + fbm(uu * 20, z * 20, seed, 2) * 0.16);
  }, { tag: 'wall', spec: 0.03 });
  return { cut, cutMat: rubble, parts: [] };
}

/** A small attic vent: a dark opening (an oculus, or square on the second house) in a stone frame, with a few terracotta pipes as a grille. */
export function ventFeature({ z = 0.42, trim = '#f4f0e6', head = 'arch', plain = false } = {}) {
  const tm = trimMat(trim), r = 0.11;
  const dark = mat('#2a2430', { tag: 'wall' });
  if (head === 'arch') {
    const cut = place(cylinder(r, -0.15, 0.3, null), { at: [0, 0, z], rx: -PI / 2 });
    const ring = solid(subtract(place(cylinder(r + 0.045, -0.01, 0.025, null), { at: [0, 0, z], rx: -PI / 2 }), place(cylinder(r, -1, 1, null), { at: [0, 0, z], rx: -PI / 2 })), tm);
    return { cut, parts: plain ? [boxAt(-r, -0.16, z - r, r, -0.13, z + r, dark)] : [boxAt(-r, -0.16, z - r, r, -0.13, z + r, dark), ring] };
  }
  const cut = boxAt(-0.15, -0.15, z - 0.08, 0.15, 0.3, z + 0.08, null);
  const tc = terracotta('#b8603a', { tag: 'wall' });
  const parts = [boxAt(-0.15, -0.16, z - 0.08, 0.15, -0.13, z + 0.08, dark), solid(subtract(boxAt(-0.19, -0.01, z - 0.12, 0.19, 0.025, z + 0.12, null), boxAt(-0.15, -1, z - 0.08, 0.15, 1, z + 0.08, null)), tm)];
  for (const ux of [-0.1, 0, 0.1]) parts.push(place(cylinder(0.035, -0.14, 0, tc), { at: [ux, 0, z], rx: -PI / 2 }));
  return { cut, parts };
}

/** A 40 px course of plain plaster for the walls under the lower houses' roofs (cistern's lowhouse props), run down below a street's edge. */
export function lowWall(color = '#ece6d8', { window = false } = {}) {
  const wall = boxAt(-0.5, -0.5, 0, 0.5, 0.5, 1, plaster(color, { axis: 'x' }));
  if (!window) return wall;
  // A small shuttered window, so a tall run of these isn't a blank cliff of plaster.
  const f = townWindow({ color: color === '#ece6d8' ? COLORS.cobalt : COLORS.sage, z0: 0.18, z1: 0.86, w: 0.34, plain: true, trim: '#f2ede2' });
  return union(subtract(wall, onFace(f.cut, 's'), plaster(color, { axis: 'x', weather: false })), ...f.parts.map((q) => onFace(q, 's')));
}

/** A niche in the wall: a small round-headed recess painted cobalt inside, a pot of geraniums on its sill. */
export function nicheFeature({ z0 = 1.25, w = 0.32, hgt = 0.56, trim = '#f2ede2' } = {}) {
  const z1 = z0 + hgt;
  const blue = mat((x, y, z) => mix(hex('#2c5aa8'), hex('#4a7cc8'), Math.max(0, Math.min(1, (z - z0) / hgt))), { tag: 'wall', spec: 0.1 });
  const parts = [solid(intersect(boxAt(-w / 2, -0.15, z0, w / 2, -0.11, z1, blue), hole(w, z0, z1, -1, 1, 'arch')), blue)];
  parts.push(boxAt(-w / 2 - 0.04, -0.12, z0 - 0.05, w / 2 + 0.04, 0.05, z0, trimMat(trim), 0.01));
  const tc = terracotta('#b8603a', { tag: 'wall' });
  parts.push(move(frustum(0.065, 0.08, 0, 0.13, tc, 0.01), 0, -0.04, z0));
  const lf = leaf(COLORS.leaf, { tag: 'wall' });
  const R = rng(29);
  for (let i = 0; i < 8; i++) parts.push(move(sphere(0.04 + R() * 0.015, i % 3 ? lf : mat(COLORS.bloomRed, { tag: 'wall', spec: 0.1 })), (R() - 0.5) * 0.14, -0.04 + (R() - 0.5) * 0.08, z0 + 0.15 + R() * 0.09));
  return { cut: hole(w, z0, z1, -0.13, 0.3, 'arch'), parts, sill: { u0: -w / 2, u1: w / 2, z: z0 - 0.05 } };
}

/** The wall's plaster, with a grimy stain running down from under each sill. */
function townWallMat(color, { face = 's', base = 0, top = 2.4, sills = [] } = {}) {
  const pl = plaster(color, { axis: face === 's' ? 'x' : 'y', stainHeight: base ? 0.5 : 0, base, top });
  const grime = hex('#8a8078');
  return mat((x, y, z, lx, ly, lz, nx, ny, nz) => {
    let c = pl.color(x, y, z, lx, ly, lz, nx, ny, nz);
    const u = face === 's' ? x : -y;
    for (const s of sills) {
      if (z > s.z || z < s.z - 0.75) continue;
      const t = (s.z - z) / 0.75, mid = (s.u0 + s.u1) / 2, half = ((s.u1 - s.u0) / 2) * (1 - t * 0.45);
      const e = Math.max(0, 1 - Math.abs(u - mid) / half);
      const n = vnoise(u * 30, z * 6, 4);
      c = mix(c, grime, Math.min(0.26, (1 - t) * e * (0.5 + n * 0.6) * 0.32));
    }
    return c;
  }, { tag: 'wall', spec: 0.02, shin: 6 });
}

/**
 * One column of a town house's wall, h tall, with `kind` on `face` ('s' or 'e'). plaster: a
 * PLASTERS name; v2: its second house (PLASTERS2: square heads, stone dressings). upper: an upper
 * storey (no plinth, windows lower). kinds: plain window window_box window_closed door shop arch
 * balcony pipe blind patch vent niche door_blue. grand: the dressed house (a string course at every
 * storey's top, moulded surrounds, keystones, stone on the second house); otherwise plain plaster,
 * openings in plain reveals with plaster sills. band: the string course (default: grand).
 */
export function townFacade(face, h, kind = 'plain', { plaster: name = 'white', v2 = false, upper = false, grand = true, band = grand, seed = 3 } = {}) {
  const P = v2 ? { ...PLASTERS[name], ...PLASTERS2[name] } : { ...PLASTERS[name], trim: TRIM1[name] };
  const plain = !grand;
  if (plain) P.trim = toHex(mix(hex(P.wall), hex('#f8f4ea'), 0.45));
  const head = v2 ? 'square' : 'arch';
  const plinth = upper ? 0 : 0.2;
  const wz0 = upper ? 0.7 : 0.95, wz1 = upper ? 1.85 : 2.0;
  const k = kind;
  let f = null;
  if (k.startsWith('window')) f = townWindow({ color: P.shutters, z0: wz0, z1: wz1, closed: k === 'window_closed', flowerBox: k === 'window_box', head, trim: P.trim, plain });
  else if (k === 'door' || k === 'door_blue') f = townDoor({ color: k === 'door_blue' ? COLORS.cobalt : P.shutters, head, trim: P.trim, z1: head === 'arch' ? 2.12 : 2.05, plain });
  else if (k === 'shop') f = townShop({ color: P.shutters, trim: P.trim, plain });
  else if (k === 'arch') f = townArch({ trim: v2 ? P.trim : '#e4d6bc' });
  else if (k === 'balcony') f = townBalcony({ color: P.shutters, trim: P.trim, head, plain });
  else if (k === 'pipe') f = pipeFeature({ h: band ? h - BAND.h : h });
  else if (k === 'blind') f = townBlind({ z0: wz0, z1: wz1, head, trim: P.trim, plain });
  else if (k === 'vent') f = ventFeature({ z: h * 0.45, trim: P.trim, head, plain });
  else if (k === 'niche') f = nicheFeature({ z0: upper ? 0.95 : 1.2, trim: P.trim });
  else if (k === 'patch') f = patchFeature({ face, seed, u: face === 's' ? 0.1 : -0.1, zc: Math.min(h - 0.45, upper ? 1.3 : 0.75), r: Math.min(0.26, h * 0.3) });
  const wm = townWallMat(P.wall, { face, base: plinth, top: band ? h - BAND.h : h, sills: f?.sill ? [f.sill] : [] });
  const parts = [boxAt(-0.5, -0.5, plinth, 0.5, 0.5, h, wm)];
  if (plinth) {
    // A plinth a shade warmer than the wall (dressed stone on the second house), standing proud and
    // running round the south-east corner.
    const pm = v2 && grand ? limestone('#cdb894', { tag: 'wall' }) : plaster('#d6cab2', { axis: face === 's' ? 'x' : 'y' });
    parts.push(boxAt(-0.5, -0.5, 0, 0.5, 0.5, plinth, pm));
    parts.push(colClip(union(boxAt(-0.6, 0.5, 0, 0.525, 0.525, plinth, pm), boxAt(-0.6, 0.5, plinth - 0.025, 0.535, 0.535, plinth, pm)), 's'));
    parts.push(colClip(union(boxAt(0.5, -0.6, 0, 0.525, 0.525, plinth, pm), boxAt(0.5, -0.6, plinth - 0.025, 0.535, 0.535, plinth, pm)), 'e'));
  }
  if (band) {
    const tm = trimMat(P.trim), { p, p2 } = BAND, b0 = h - BAND.h;
    parts.push(colClip(union(boxAt(-0.6, 0.5, b0, 0.5 + p, 0.5 + p, h - 0.03, tm), boxAt(-0.6, 0.5, h - 0.03, 0.5 + p2, 0.5 + p2, h, tm)), 's'));
    parts.push(colClip(union(boxAt(0.5, -0.6, b0, 0.5 + p, 0.5 + p, h - 0.03, tm), boxAt(0.5, -0.6, h - 0.03, 0.5 + p2, 0.5 + p2, h, tm)), 'e'));
  }
  let body = union(parts);
  if (!f) return body;
  body = subtract(body, onFace(f.cut, face), f.cutMat ?? plaster(P.wall, { axis: 'x', weather: false }));
  return union(body, ...f.parts.map((q) => onFace(q, face)));
}

// ---------------------------------------------------------------------------
// Wall dressings drawn over the faces (iso-kit draws them at layers 0.11–0.13, after a column's
// faces): cornices, quoins, a downpipe between two houses, a vine, a wall lamp. Each is the
// dressing alone, built on the column [−0.5, 0.5]² from z = 0; south runs reach round the
// south-east corner (to x = 0.5 + their projection), east runs likewise, so they join along a row
// and close at a corner.

/** A run along the south face (outward +y) from x0 to x1, or the same turned onto the east face. */
const onEast = (build, P) => place(build(-0.5 - P, 0.6), { rz: -PI / 2 });

/**
 * A cornice crowning a wall, `ch` tall (its top at the wall's top). style 'a': a moulded cornice
 * (a fascia, a cove in shade, a corona); 'b': a slab on a row of small corbels; 'c': the Genoese
 * eave, two courses of terracotta tile ends under a plaster fillet.
 */
export function cornice(style = 'a', face = 's', { trim = '#f4f0e6' } = {}) {
  const tm = trimMat(trim);
  const P = style === 'c' ? 0.16 : 0.15;
  const run = (x0, x1) => {
    const bx = (z0, z1, p, m = tm) => boxAt(x0, 0.5, z0, x1, 0.5 + p, z1, m);
    if (style === 'a') {
      // The cove: its face slopes out from 0.04 at z 0.07 to 0.13 at z 0.16 (normal tilted ~45° down, in shade).
      const cove = custom((x, y, z) => Math.max(x0 - x, x - x1, 0.07 - z, z - 0.165, 0.5 - y, (y - 0.5 - (0.04 + (Math.max(0, Math.min(0.09, z - 0.07)) * 1.0))) * 0.7), [x0, 0.5, 0.07, x1, 0.64, 0.165], tm);
      return union(bx(0, 0.07, 0.045), cove, bx(0.16, 0.23, 0.14), bx(0.23, 0.25, 0.15));
    }
    if (style === 'b') {
      const parts = [bx(0, 0.05, 0.04), bx(0.17, 0.24, 0.14), bx(0.24, 0.26, 0.15)];
      for (let u = -0.375; u < x1; u += 0.25) if (u - 0.03 >= x0 - 0.001) parts.push(boxAt(u - 0.028, 0.5, 0.05, u + 0.028, 0.5 + 0.12, 0.17, tm), boxAt(u - 0.028, 0.5, 0.11, u + 0.028, 0.5 + 0.13, 0.17, tm));
      return intersect(union(parts), boxAt(x0, 0.49, -0.1, x1, 1, 1, tm));
    }
    // 'c': tile ends (half-cylinders, round side down) in two courses, the upper stepping out further.
    const tc = terracotta('#bc6440', { tag: 'wall' });
    const pl = plaster('#ece6d8', { axis: 'x', weather: false });
    const parts = [bx(0, 0.04, 0.03, pl), bx(0.1, 0.12, 0.09, pl), bx(0.2, 0.24, 0.16, pl)];
    for (const [zc, p, ph] of [[0.1, 0.09, 0], [0.2, 0.15, 0.0625]]) {
      for (let u = -0.5 + ph; u < x1 + 0.07; u += 0.125) {
        const t = place(cylinder(0.052, 0.5, 0.5 + p, tc), { at: [u, 0, zc], rx: -PI / 2 });
        parts.push(intersect(t, boxAt(u - 0.06, 0.5, zc - 0.06, u + 0.06, 0.5 + p, zc, tc)));
      }
    }
    return intersect(union(parts), boxAt(x0, 0.49, -0.1, x1, 1, 1, tm));
  };
  return face === 's' ? colClip(run(-0.6, 0.5 + P), 's') : colClip(onEast(run, P), 'e');
}
export const CORNICE_H = { a: 0.25, b: 0.26, c: 0.24 };

/**
 * Quoins up a corner, from z0 to z1: dressed stones alternately long and short, 0.02 proud. corner:
 * 'se' (both faces of the south-east corner), 'sw' (the south face's west end), 'ne' (the east face's north end).
 */
export function quoins(corner = 'se', { z0 = 0, z1 = 2.4, stone = '#dccbaa' } = {}) {
  const m = limestone(stone, { tag: 'wall' });
  const parts = [];
  const course = 0.4, t = 0.022; // big blocks: small ones read as a zipper at 1x
  for (let i = 0, z = z0; z < z1 - 0.02; i++, z += course) {
    const zt = Math.min(z1, z + course - 0.03);
    const long = (Math.round(z / course) % 2) === 0;
    const a = long ? 0.36 : 0.22, b = long ? 0.22 : 0.36; // along the south face, along the east face
    if (corner === 'se') parts.push(boxAt(0.5 - a, 0.5, z, 0.5 + t, 0.5 + t, zt, m, 0.006), boxAt(0.5, 0.5 - b, z, 0.5 + t, 0.5 + t, zt, m, 0.006));
    if (corner === 'sw') parts.push(boxAt(-0.52, 0.5, z, -0.5 + a, 0.5 + t, zt, m, 0.006));
    if (corner === 'ne') parts.push(boxAt(0.5, -0.52, z, 0.5 + t, -0.5 + b, zt, m, 0.006));
  }
  return corner === 'sw' ? colClip(union(parts), 's') : corner === 'ne' ? colClip(union(parts), 'e') : union(parts);
}

/** A cast-iron downpipe on the line between two houses (x = −0.5), h tall; `top`: its hopper under the course; `foot`: a shoe kicking out over the paving. */
export function downpipe({ h = 2.4, top = false, foot = false } = {}) {
  const ir = iron('#6a6c74');
  const x = -0.5, y = 0.585;
  // (The hopper stays well under the eave: a hipped roof next door is drawn before this column.)
  const ht = top ? h - BAND.h - 0.2 : h;
  const parts = [move(cylinder(0.03, foot ? 0.12 : 0, ht, ir, 0.008), x, y, 0)];
  for (const z of [0.6, 1.6].filter((z) => z < ht - 0.15)) parts.push(boxAt(x - 0.045, 0.5, z, x + 0.045, y + 0.035, z + 0.035, ir));
  if (top) parts.push(move(frustum(0.045, 0.075, ht - 0.13, ht, ir, 0.01), x, y, 0));
  if (foot) parts.push(capsule([x, y, 0.13], [x, y + 0.12, 0.04], 0.034, ir));
  return union(parts);
}

/** A climbing vine on the south face: a bougainvillea, rooted at the foot (`root`) or carried on from below, spreading as it climbs. */
export function wallVine({ h = 2.4, root = true, seed = 5 } = {}) {
  const R = rng(seed);
  const lf = mat((x, y, z) => mix(hex('#3e6e2e'), hex('#6a9a44'), vnoise(x * 30, y * 30, z * 30)), { tag: 'leaf', spec: 0.15 });
  const bloom = mat('#c8387a', { tag: 'leaf', spec: 0.1 });
  const bloom2 = mat('#e0569a', { tag: 'leaf', spec: 0.1 });
  const stem = wood('#5a4430', { grain: 'z' });
  const parts = [];
  if (root) {
    parts.push(capsule([0.05, 0.56, 0], [0.0, 0.55, 1.0], 0.025, stem), capsule([0.0, 0.55, 1.0], [-0.15, 0.55, 2.0], 0.018, stem), capsule([0.0, 0.55, 1.0], [0.25, 0.55, 2.2], 0.016, stem));
    parts.push(boxAt(-0.12, 0.5, 0, 0.2, 0.68, 0.05, mat('#7a6a58', { tag: 'wall' })));
  }
  const z0 = root ? 0.3 : 0, n = root ? 36 : 34;
  for (let i = 0; i < n; i++) {
    const z = z0 + Math.sqrt(R()) * (h - z0 - 0.15);
    const spread = root ? 0.08 + (z - z0) * 0.17 : 0.42;
    const x = Math.max(-0.48, Math.min(0.46, (R() - 0.5) * 2 * spread + (root ? 0.03 : 0)));
    parts.push(move(ellipsoid(0.09 + R() * 0.05, 0.05, 0.07 + R() * 0.04, lf), x, 0.55 + R() * 0.04, z));
    if (R() < 0.55) parts.push(move(sphere(0.035 + R() * 0.02, R() < 0.6 ? bloom : bloom2), x + (R() - 0.5) * 0.1, 0.6 + R() * 0.04, z + (R() - 0.5) * 0.08));
  }
  return union(parts);
}

/** A lantern on a scrolled iron bracket off the south face, above a door's height. */
export function wallLamp({ lit = false } = {}) {
  const ir = iron('#2a2a36');
  const gl = lit ? mat('#ffd890', { tag: 'prop', emit: 1 }) : mat('#a8b8c8', { tag: 'prop', spec: 1.2, shin: 60 });
  return union(
    boxAt(-0.06, 0.5, 2.05, 0.06, 0.53, 2.25, ir),
    capsule([0, 0.52, 2.2], [0, 0.8, 2.2], 0.014, ir), capsule([0, 0.52, 2.08], [0, 0.72, 2.2], 0.01, ir),
    capsule([0, 0.8, 2.2], [0, 0.8, 2.12], 0.008, ir),
    move(frustum(0.07, 0.09, 1.9, 2.08, gl, 0.01), 0, 0.8, 0), move(frustum(0.1, 0.02, 2.08, 2.15, ir, 0.01), 0, 0.8, 0), move(cylinder(0.05, 1.86, 1.9, ir), 0, 0.8, 0),
  );
}

// ---------------------------------------------------------------------------
// Roof things for the town's flat roofs

/** A stair-head on a roof terrace: a small whitewashed room with a barrel-vaulted top and a door onto the roof. */
export function roofRoom({ color = '#ece6d8', door = COLORS.cobalt } = {}) {
  const pl = plaster(color, { axis: 'x', top: 1.25 });
  const hw = 0.38, hd = 0.36, wh = 1.2;
  const parts = [boxAt(-hw, -hd, 0, hw, hd, wh, pl, 0.02)];
  // The vault: a half-cylinder along y over the room.
  parts.push(intersect(place(cylinder(hw, -hd, hd, plaster('#f2ede2', { axis: 'y', weather: false }), 0.02), { at: [0, 0, wh - 0.02], rx: -PI / 2 }), boxAt(-hw, -hd, wh - 0.02, hw, hd, wh + hw, pl)));
  parts.push(boxAt(-0.2, hd - 0.02, 0.02, 0.2, hd + 0.02, 1.0, paintedWood(door, { tag: 'wall' })));
  parts.push(boxAt(-0.24, hd - 0.01, 1.0, 0.24, hd + 0.04, 1.06, plaster('#f2ede2', { axis: 'x', weather: false })));
  return union(parts);
}

/** A pergola over part of a roof terrace (2 tiles along x): posts, beams and a vine canopy. */
export function roofPergola() {
  const w = wood('#7a5a3c', { grain: 'z' }), wx = wood('#7a5a3c', { grain: 'x' });
  const lf = mat((x, y, z) => mix(hex('#3e6e2e'), hex('#74a04a'), vnoise(x * 24, y * 24, z * 24)), { tag: 'leaf', spec: 0.15 });
  const parts = [];
  for (const [x, y] of [[-0.75, -0.3], [0.75, -0.3], [-0.75, 0.3], [0.75, 0.3]]) parts.push(boxAt(x - 0.035, y - 0.035, 0, x + 0.035, y + 0.035, 1.45, w));
  for (const y of [-0.3, 0.3]) parts.push(boxAt(-0.85, y - 0.03, 1.4, 0.85, y + 0.03, 1.48, wx));
  for (let x = -0.7; x <= 0.71; x += 0.2) parts.push(boxAt(x - 0.02, -0.42, 1.48, x + 0.02, 0.42, 1.52, w));
  const R = rng(9);
  for (let i = 0; i < 30; i++) parts.push(move(ellipsoid(0.16, 0.13, 0.06, lf), (R() - 0.5) * 1.5, (R() - 0.5) * 0.7, 1.53 + R() * 0.05));
  for (let i = 0; i < 4; i++) parts.push(move(ellipsoid(0.07, 0.07, 0.25, lf), -0.75 + (i % 2) * 1.5 + 0.06, (i < 2 ? -0.3 : 0.3) + 0.05, 1.0));
  // A pot at the foot of a post.
  parts.push(move(frustum(0.1, 0.13, 0, 0.24, terracotta('#b8603a'), 0.01), -0.6, 0.3, 0));
  return union(parts);
}

/** Washing on a line between two posts across a roof (2 tiles along x). */
export function roofWashing({ seed = 2 } = {}) {
  const post = wood('#7a5a3c', { grain: 'z' });
  const R = rng(seed);
  const parts = [boxAt(-0.85, -0.03, 0, -0.79, 0.03, 1.25, post), boxAt(0.79, -0.03, 0, 0.85, 0.03, 1.25, post), capsule([-0.82, 0, 1.2], [0.82, 0, 1.17], 0.007, mat('#d0c8b8', { tag: 'cloth' }))];
  const cols = ['#f4f0e8', '#e8a090', '#a8c8d8', '#f0e0a0', '#f4f0e8', '#c8d8b0'];
  let x = -0.7;
  while (x < 0.6) {
    const cw = 0.18 + R() * 0.28, dr = 0.25 + R() * 0.4;
    parts.push(boxAt(x, -0.01, 1.18 - dr, Math.min(0.75, x + cw), 0.01, 1.18, mat(cols[Math.floor(R() * cols.length)], { tag: 'cloth', spec: 0.05 })));
    x += cw + 0.06 + R() * 0.1;
  }
  return union(parts);
}

/** A tall chimney stack (a kitchen's, or a bakery's) with a little tiled cap. */
export function roofStack({ h = 1.7 } = {}) {
  const pl = plaster('#e6e0d2', { axis: 'x', top: h, stain: '#6a6260' });
  const tc = terracotta('#b8603a');
  return union(
    boxAt(-0.22, -0.2, 0, 0.22, 0.2, h, pl, 0.02),
    boxAt(-0.27, -0.25, h - 0.02, 0.27, 0.25, h + 0.06, mat('#efe8dc', { tag: 'wall' }), 0.02),
    custom((x, y, z) => Math.max(Math.abs(x) - 0.26, Math.abs(y) - 0.24, z - (h + 0.34 - Math.abs(y) * 0.9), h + 0.2 - z), [-0.26, -0.24, h + 0.2, 0.26, 0.24, h + 0.35], tc),
    ...[-0.16, 0.16].map((x) => boxAt(x - 0.05, -0.05, h + 0.06, x + 0.05, 0.05, h + 0.2, tc)),
  );
}

/** A roof terrace's edge as a railing on a low curb (instead of a parapet), on one edge of the tile. */
export function roofRail(edge, color = '#ece6d8') {
  const axis = edge === 'n' || edge === 's' ? 'x' : 'y';
  const pl = plaster(color, { axis, weather: false });
  const ir = iron('#2e2e3a');
  const t = 0.14, o = edge === 's' || edge === 'e' ? 0.5 - t / 2 : -0.5 + t / 2;
  const parts = [axis === 'x' ? boxAt(-0.5, o - t / 2, 0, 0.5, o + t / 2, 0.12, pl) : boxAt(o - t / 2, -0.5, 0, o + t / 2, 0.5, 0.12, pl)];
  const P = (u, z) => (axis === 'x' ? [u, o, z] : [o, u, z]);
  parts.push(capsule(P(-0.5, 0.9), P(0.5, 0.9), 0.018, ir), capsule(P(-0.5, 0.25), P(0.5, 0.25), 0.01, ir));
  for (let i = 0; i < 5; i++) parts.push(capsule(P(-0.4 + i * 0.2, 0.12), P(-0.4 + i * 0.2, 0.9), 0.009, ir));
  return union(parts);
}

// ---------------------------------------------------------------------------
// Roofs and domes

/** A hipped terracotta roof over a w×d block, eaves just past the walls; base at z = 0. */
export function hipRoof(w, d, { rise = 0.55, seed = 1 } = {}) {
  // The eave overhangs the walls by 0.18 (a shadow line under it), its edge a thick course of tiles.
  const hw = w / 2, hd = d / 2, ov = 0.18;
  const m0 = Math.min(hw, hd);
  const tile = mat((x, y, z) => {
    const c = hex('#c4643e');
    const onX = Math.abs(x) / hw > Math.abs(y) / hd;
    const along = onX ? y : x, across = onX ? x : y;
    const ridge = Math.abs(Math.sin((along + 10) * PI * 5));
    const course = ((Math.abs(across) + 10) * 4.5) % 1;
    const n = vnoise(Math.floor((along + 10) * 5), Math.floor((across + 10) * 4.5), seed);
    const moss = fbm(x * 2, y * 2, seed, 2) > 0.66 ? 0.85 : 1;
    const k = (0.72 + ridge * 0.3) * (course > 0.88 ? 0.75 : 1) * (0.88 + n * 0.22) * moss;
    return [c[0] * k, c[1] * k * (moss < 1 ? 1.05 : 1), c[2] * k];
  }, { tag: 'roof', spec: 0.12 });
  return custom((x, y, z) => {
    const t = Math.min(hw + ov - Math.abs(x), hd + ov - Math.abs(y)) / m0;
    const top = 0.02 + Math.max(0, Math.min(1, t)) * rise * Math.min(1, m0 / 1.2);
    return Math.max((z - top) * 0.6, -0.14 - z, Math.abs(x) - hw - ov, Math.abs(y) - hd - ov);
  }, [-hw - ov, -hd - ov, -0.16, hw + ov, hd + ov, rise + 0.05], tile);
}

/** A flat roof's edge: a low whitewashed lip along x or y (as a 1-tile prop). */
export function roofLip(dir = 'x', color = '#ece6d8') {
  const pl = plaster(color, { axis: dir, weather: false });
  return dir === 'x' ? boxAt(-0.5, -0.1, 0, 0.5, 0.1, 0.22, pl, 0.04) : boxAt(-0.1, -0.5, 0, 0.1, 0.5, 0.22, pl, 0.04);
}

/** A Tessel dome: blue, on a squat drum with round windows, a small moon finial. (Never an Aegean postcard.) */
export function dome(r = 0.9, { drum = 0.45 } = {}) {
  const blue = mat((x, y, z, lx, ly, lz) => {
    const c = hex('#3a6cc0');
    const rib = Math.abs(Math.sin(Math.atan2(ly, lx) * 8)) > 0.96 ? 0.82 : 1;
    return c.map((v) => v * rib * (0.92 + vnoise(lx * 10, ly * 10, lz * 10) * 0.12));
  }, { tag: 'roof', spec: 0.5, shin: 30 });
  const pl = plaster('#ece6d8', { axis: 'x' });
  const parts = [
    cylinder(r * 1.05, 0, drum, pl, 0.03),
    intersect(move(sphere(r, blue), 0, 0, drum), boxAt(-r - 0.1, -r - 0.1, drum, r + 0.1, r + 0.1, drum + r + 0.1, blue)),
    move(torus(r * 1.06, 0.04, plaster('#f2ece2')), 0, 0, drum),
    capsule([0, 0, drum + r], [0, 0, drum + r + 0.25], 0.025, brass()),
    place(torus(0.08, 0.02, brass()), { at: [0, 0, drum + r + 0.33], ry: PI / 2 }),
  ];
  // Oculi round the drum.
  const glassM = mat('#2a3048', { tag: 'glass', spec: 1 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2;
    parts.push(place(cylinder(0.08, -0.03, 0.03, glassM), { at: [Math.cos(a) * r * 1.04, Math.sin(a) * r * 1.04, drum * 0.55], ry: PI / 2, rz: a }));
  }
  return union(parts);
}

// ---------------------------------------------------------------------------
// Street furniture

/** A street lamp: an iron post with a lantern; `lit` glows (for dusk and night). */
export function streetLamp({ lit = false } = {}) {
  const ir = iron('#2a2a36');
  const glass = lit ? mat('#ffd890', { tag: 'prop', emit: 1 }) : mat('#a8b8c8', { tag: 'prop', spec: 1.2, shin: 60 });
  return union(
    move(cylinder(0.1, 0, 0.1, ir, 0.02), 0, 0, 0),
    roundCone([0, 0, 0.08], [0, 0, 2.3], 0.05, 0.03, ir),
    move(frustum(0.1, 0.13, 2.3, 2.58, glass, 0.01), 0, 0, 0),
    move(frustum(0.16, 0.03, 2.58, 2.72, ir, 0.01), 0, 0, 0),
    move(sphere(0.03, ir), 0, 0, 2.76),
    capsule([0, 0, 2.05], [0.18, 0, 2.15], 0.012, ir), capsule([0, 0, 2.05], [-0.18, 0, 2.15], 0.012, ir),
  );
}

/** A bay tree trimmed into a ball, in a terracotta pot. */
export function bayPot() {
  const lf = mat((x, y, z) => mix(hex('#3a6a30'), hex('#6a9a48'), vnoise(x * 30, y * 30, z * 30)), { tag: 'leaf', spec: 0.2 });
  const tc = terracotta('#b8603a');
  const ballLeaf = custom((x, y, z) => (Math.hypot(x, y, z - 0.88) - 0.32 + (vnoise(x * 25, y * 25, z * 25) - 0.5) * 0.05) * 0.8, [-0.36, -0.36, 0.5, 0.36, 0.36, 1.25], lf);
  return union(frustum(0.16, 0.2, 0, 0.36, tc, 0.01), move(torus(0.2, 0.03, tc), 0, 0, 0.35), capsule([0, 0, 0.35], [0, 0, 0.6], 0.025, wood('#6a4a30')), ballLeaf);
}

/** A wooden crate and a barrel (market and harbor clutter). */
export const crate = () => boxAt(-0.3, -0.3, 0, 0.3, 0.3, 0.5, wood('#a87a48', { grain: 'x' }), 0.02);
export function barrel() {
  const w = wood('#8a5a34', { grain: 'z' });
  return union(
    custom((x, y, z) => Math.max(Math.hypot(x, y) - (0.26 + 0.04 * Math.sin(Math.max(0, Math.min(1, z / 0.8)) * PI)), -z, z - 0.8), [-0.31, -0.31, 0, 0.31, 0.31, 0.8], w),
    move(torus(0.285, 0.015, iron()), 0, 0, 0.15), move(torus(0.285, 0.015, iron()), 0, 0, 0.65),
  );
}

/** An awning over a door or shopfront, projecting from a south face (the prop stands on that tile). */
export function awning(color = '#d05848') {
  const c = hex(color), cream = hex('#f0e6d0');
  const cloth = mat((x) => (Math.floor((x + 1) * 6) % 2 ? c : cream), { tag: 'cloth', spec: 0.05 });
  const pts = [];
  return union(
    custom((x, y, z) => {
      // A sloping canvas from the wall (y = 0.5, z = 2.45) out to y = -0.2, z = 2.15, with a scalloped edge.
      const t = Math.max(0, Math.min(1, (0.5 - y) / 0.7));
      const zz = 2.45 - t * 0.3;
      const scal = y < -0.15 ? 0.04 * Math.abs(Math.sin(x * PI * 6)) : 0;
      return Math.max(Math.abs(z - zz) - 0.012, Math.abs(x) - 0.48, y - 0.5, -0.2 - scal - y) * 0.8;
    }, [-0.5, -0.3, 2.0, 0.5, 0.5, 2.5], cloth),
    capsule([-0.46, -0.18, 2.16], [-0.46, 0.48, 2.42], 0.01, iron()), capsule([0.46, -0.18, 2.16], [0.46, 0.48, 2.42], 0.01, iron()),
  );
  void pts;
}

/** A hanging sign on an iron bracket off a south face; `color` paints the board. */
export function hangingSign(color = '#3a6cc0', emblem = '#f0d080') {
  const ir = iron('#2a2a36');
  const board = mat((x, y, z, lx, ly, lz) => (Math.hypot(lx, lz) < 0.08 ? hex(emblem) : hex(color)), { tag: 'prop', spec: 0.2 });
  return union(
    capsule([0, 0.5, 2.3], [0, 0.0, 2.3], 0.015, ir),
    capsule([0, 0.5, 2.05], [0, 0.15, 2.3], 0.01, ir),
    capsule([0, 0.05, 2.3], [0, 0.05, 2.22], 0.006, ir), capsule([0, -0.2, 2.3], [0, -0.2, 2.22], 0.006, ir),
    move(box(0.02, 0.18, 0.13, board, 0.01), 0, -0.07, 2.08),
  );
}

/** An iron railing along x (or y) through the tile's center, 0.9 m. */
export function railing(dir = 'x') {
  const ir = iron('#2a2a36');
  const parts = [capsule([-0.5, 0, 0.9], [0.5, 0, 0.9], 0.02, ir), capsule([-0.5, 0, 0.15], [0.5, 0, 0.15], 0.012, ir)];
  for (let i = 0; i < 5; i++) parts.push(capsule([-0.4 + i * 0.2, 0, 0], [-0.4 + i * 0.2, 0, 0.9], 0.01, ir));
  const r = union(parts);
  return dir === 'x' ? r : place(r, { rz: PI / 2 });
}

/** A laundry line across a street along x (the span w tiles), sheets and shirts on it, at height zl. */
export function laundryLine(w = 3, { zl = 3.2, seed = 1, colors = ['#f4f0e8', '#e8a090', '#a8c8d8', '#f0e0a0'] } = {}) {
  const R = rng(seed);
  const parts = [capsule([-w / 2, 0, zl], [w / 2, 0, zl - 0.05], 0.008, mat('#d0c8b8', { tag: 'cloth' }))];
  let x = -w / 2 + 0.2;
  while (x < w / 2 - 0.4) {
    const cw = 0.25 + R() * 0.35, ch = 0.3 + R() * 0.4, col = colors[Math.floor(R() * colors.length)];
    parts.push(boxAt(x, -0.01, zl - ch, x + cw, 0.01, zl, mat(col, { tag: 'cloth', emit: 0.12 })));
    x += cw + 0.1 + R() * 0.3;
  }
  return union(parts);
}

/** A stepped stone bridge over a canal, crossing along y (w wide, len long, rising h). */
export function bridge({ w = 2, len = 4, h = 0.9 } = {}) {
  const st = limestone('#d4c09c', { tag: 'prop' });
  const parts = [];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const y0 = -len / 2 + (i / n) * len, y1 = y0 + len / n;
    const mid = Math.sin(((i + 0.5) / n) * PI);
    parts.push(boxAt(-w / 2, y0, -1.2, w / 2, y1 + 0.001, h * mid, st, 0.01));
  }
  // The arch underneath.
  const arch = place(cylinder(len * 0.32, -w, w, null), { at: [0, 0, -1.25], ry: PI / 2 });
  const body = subtract(union(parts), arch, limestone('#a89878', { tag: 'prop' }));
  const parapetM = plaster('#ece6d8');
  return union(body, ...[-1, 1].map((s) => custom((x, y, z) => {
    const top = h * Math.sin(Math.max(0, Math.min(1, (y + len / 2) / len)) * PI) + 0.45;
    return Math.max(Math.abs(x - s * (w / 2 - 0.1)) - 0.1, Math.abs(y) - len / 2, z - top, -1.2 - z);
  }, [-w / 2 - 0.1, -len / 2, -1.2, w / 2 + 0.1, len / 2, h + 0.5], parapetM)));
}

/** A mooring post. */
export const mooringPost = () => union(roundCone([0, 0, -0.6], [0, 0, 0.6], 0.09, 0.07, wood('#6a4a30')), move(sphere(0.08, wood('#5a3a24')), 0, 0, 0.62));

void box; void smooth; void leaf; void ellipsoid; void bronze; void stairFlight; void onFace; void wallColumn; void doorFeature;

const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');

/** A flat roof's top: whitewashed slabs as on the court's roof terraces, tinted a little toward the house's plaster. */
export function roofTopFor(color) {
  return deck({ q: 'nw', base: toHex(mix(hex('#d8d0c2'), hex(color), 0.3)) });
}

/**
 * A flat roof's parapet along one edge of a tile ('n', 's', 'e', 'w'): a low wall in the house's
 * plaster with a limestone coping, its outer face flush with the wall below. Origin at the tile's
 * center on the roof (z 0).
 */
export function roofParapet(edge, color) {
  const axis = edge === 'n' || edge === 's' ? 'x' : 'y';
  const pl = plaster(color, { axis, weather: false });
  const cope = limestone('#e4d8c0', { tag: 'wall' });
  const H = 0.32, t = 0.16;
  const along = (a0, a1, b0, b1, z0, z1, m, r) => (axis === 'x' ? boxAt(a0, b0, z0, a1, b1, z1, m, r) : boxAt(b0, a0, z0, b1, a1, z1, m, r));
  const [b0, b1] = edge === 's' || edge === 'e' ? [0.5 - t, 0.5] : [-0.5, -0.5 + t];
  return union(along(-0.5, 0.5, b0, b1, 0, H, pl), along(-0.5, 0.5, b0 - 0.025, b1 + 0.025, H, H + 0.06, cope, 0.015));
}

/** A chimney stack on a flat roof: a plastered stack with a coping and two terracotta pots. */
export function roofChimney({ seed = 1 } = {}) {
  const pl = plaster('#e8e2d6', { axis: 'x', top: 0.95, stain: '#7a7270' });
  const tc = terracotta('#b8603a');
  const R = rng(seed);
  const parts = [boxAt(-0.3, -0.22, 0, 0.3, 0.22, 0.95, pl, 0.03), boxAt(-0.34, -0.26, 0.93, 0.34, 0.26, 1.02, mat('#f0eae0', { tag: 'wall' }), 0.03)];
  for (const px of [-0.13, 0.13]) {
    const h = 0.22 + R() * 0.12;
    parts.push(move(frustum(0.09, 0.075, 1.02, 1.02 + h, tc, 0.01), px, 0, 0), move(torus(0.08, 0.016, tc), px, 0, 1.02 + h));
  }
  return union(parts);
}

/** The Moonshine Night basin set out on a roof: a shallow tin basin of water on a slab. */
export function roofBasin() {
  const tin = mat('#8a9098', { tag: 'prop', spec: 0.7, shin: 30 });
  const water = mat('#b8c8e0', { tag: 'prop', spec: 1.4, shin: 60 });
  return union(
    cylinder(0.32, 0, 0.03, limestone('#d8ccb4', { tag: 'prop' }), 0.01),
    subtract(cylinder(0.26, 0.03, 0.17, tin, 0.02), cylinder(0.23, 0.06, 0.3, tin), tin),
    cylinder(0.23, 0.12, 0.13, water),
  );
}

/** A galvanized water tank on an iron stand. */
export function roofTank() {
  const gal = mat((x, y, z) => mix(hex('#9aa2a8'), hex('#7e868c'), (Math.sin(z * 40) * 0.5 + 0.5) * 0.4), { tag: 'prop', spec: 0.8, shin: 30 });
  const ir = iron('#3a3a42');
  const parts = [cylinder(0.36, 0.32, 0.98, gal, 0.03), move(frustum(0.37, 0.08, 0.98, 1.1, gal, 0.01), 0, 0, 0)];
  for (const [x, y] of [[-0.26, -0.26], [0.26, -0.26], [-0.26, 0.26], [0.26, 0.26]]) parts.push(boxAt(x - 0.03, y - 0.03, 0, x + 0.03, y + 0.03, 0.34, ir));
  parts.push(boxAt(-0.32, -0.32, 0.3, 0.32, 0.32, 0.34, ir));
  // A rust streak and a pipe running down.
  parts.push(capsule([0.3, 0.2, 0.5], [0.42, 0.3, 0.02], 0.02, ir));
  return union(parts);
}

/** A roof hatch: a raised curb with a planked lid. */
export function roofHatch() {
  const w = wood('#7a5638', { grain: 'x' });
  return union(
    subtract(boxAt(-0.34, -0.34, 0, 0.34, 0.34, 0.12, plaster('#e0d8ca'), 0.02), boxAt(-0.26, -0.26, 0.04, 0.26, 0.26, 0.3, null)),
    boxAt(-0.29, -0.29, 0.1, 0.29, 0.29, 0.15, w, 0.01),
    boxAt(-0.04, -0.2, 0.15, 0.04, 0.2, 0.17, iron('#3a3a42')),
  );
}

/**
 * The wall beside a flight of steps (1×1, beside a tile of stairs descending one 40 px run toward
 * +y): ashlar rising from 40 px below the flight's low edge to a top that slopes with the flight,
 * capped by a sloping parapet with a coping, so a column of these makes one continuous wall down
 * the flight. Origin at the tile's center, at the flight's low edge minus 40 px. foot: the last tile
 * of a flight, built from its own low edge (origin there) so it doesn't drop below the landing.
 */
export function flightSide({ foot = false } = {}) {
  const st = mat((x, y, z, lx, ly, lz, nx, ny, nz) => {
    const u = Math.abs(nx) > Math.abs(ny) ? y : x;
    const course = Math.floor((z + 100) / 0.4), off = course % 2 ? 0.5 : 0;
    const bu = (u + 10) * 2 + off, blk = Math.floor(bu), fu = bu - blk, fz = ((z + 100) / 0.4) % 1;
    const joint = Math.min(fu, 1 - fu) < 0.035 || Math.min(fz, 1 - fz) < 0.05;
    const c = mix(hex('#cdb898'), hex('#dcc8a8'), hash3(blk, course, 23));
    return c.map((v) => v * (joint ? 0.74 : 1) * (0.9 + fbm((u + 0.5) * 8, z * 8, 1, 3, 8) * 0.14));
  }, { tag: 'wall', spec: 0.06 });
  const pl = plaster('#ece6d8', { axis: 'y', weather: false });
  const cope = limestone('#e8dcc4', { tag: 'wall' });
  const base = foot ? 0 : 1; // the flight's low edge above the origin
  const top = (y) => base + 0.5 - y; // the flight's surface: 1 above the low edge at the north edge, 0 at the south
  const slope = (H) => custom((x, y, z) => Math.max(Math.abs(x) - 0.5, Math.abs(y) - 0.5, -z, (z - top(y) - H) / 1.12), [-0.5, -0.5, 0, 0.5, 0.5, base + 1 + H + 0.1], st);
  const wall = slope(0);
  const para = custom((x, y, z) => Math.max(Math.abs(x) - 0.09, Math.abs(y) - 0.5, top(y) - 0.02 - z, (z - top(y) - 0.34) / 1.12), [-0.1, -0.5, base - 0.02, 0.1, 0.5, base + 1.4], pl);
  const coping = custom((x, y, z) => Math.max(Math.abs(x) - 0.13, Math.abs(y) - 0.5, top(y) + 0.33 - z, (z - top(y) - 0.4) / 1.12), [-0.14, -0.5, base + 0.3, 0.14, 0.5, base + 1.45], cope);
  return union(wall, para, coping);
}

/** A newel post at the head or foot of a flight's wall: a square pier with a cap and a ball. */
export function flightNewel() {
  const pl = plaster('#ece6d8', { axis: 'x', weather: false });
  const cope = limestone('#e8dcc4', { tag: 'wall' });
  return union(boxAt(-0.16, -0.16, 0, 0.16, 0.16, 0.62, pl, 0.02), boxAt(-0.2, -0.2, 0.62, 0.2, 0.2, 0.7, cope, 0.02), move(sphere(0.11, cope), 0, 0, 0.8));
}

/** A quay wall at a canal: limestone blocks darkened and greened toward the water, with a tide line. */
export function quayWall(h) {
  const mt = mat((x, y, z) => {
    const u = Math.abs(x) > Math.abs(y) ? y : x;
    const course = Math.floor((z + 100) / 0.4), off = course % 2 ? 0.5 : 0;
    const bu = (u + 0.5) * 2 + off, blk = Math.floor(bu), fu = bu - blk, fz = ((z + 100) / 0.4) % 1;
    const joint = Math.min(fu, 1 - fu) < 0.035 || Math.min(fz, 1 - fz) < 0.05;
    let c = mix(hex('#bca88a'), hex('#d0bc9c'), hash3(((blk % 2) + 2) % 2, course, 21));
    const wet = Math.max(0, 1 - z / 0.6);
    c = mix(c, hex('#4a5a48'), wet * 0.7);
    return c.map((v) => v * (joint ? 0.72 : 1) * (0.9 + fbm((u + 0.5) * 8, z * 8, 1, 3, 8) * 0.16));
  }, { tag: 'wall', spec: 0.08 });
  return boxAt(-0.5, -0.5, 0, 0.5, 0.5, h, mt);
}

/**
 * A flagstone with a moon-eye set in it: a round blue glass stud, the top of a
 * Founders' light-pipe. lit: it glows relic cyan (Act 3 on, at dusk and night).
 */
export function moonEyeStone({ lit = false } = {}) {
  const glass = lit ? mat('#68f0e0', { tag: 'floor', emit: 1 }) : mat('#4a88c8', { tag: 'floor', spec: 1.2, shin: 60, emit: 0.15 });
  const rim = mat('#a89070', { tag: 'floor', spec: 0.4 });
  return union(
    flagstones({ q: 'nw' }),
    cylinder(0.11, -0.03, 0.002, rim, 0.01),
    intersect(sphere(0.085, glass), boxAt(-0.1, -0.1, -0.01, 0.1, 0.1, 0.05, glass)),
  );
}

/**
 * The piano's scrape across the paving (a decal over the floor, nothing else): two pale gouges a
 * castor-width apart, dark at their edges. 'x' runs along x, 'y' along y, 'turn' comes in along x
 * from the west and turns to leave south.
 */
export function scrape(kind = 'x') {
  // Broken, irregular scuffs a shade paler than the paving, streaked along the drag, with the odd
  // short dark gouge (crisp white curves read as tram lines). Noise along the track repeats every
  // tile, so a run of tiles joins up.
  const scuff = hex('#e6dac0'), gouge = hex('#8a7a62');
  const along = (x, y) => (kind === 'x' ? x + 0.5 : kind === 'y' ? y + 0.5 : Math.atan2(0.5 - y, x + 0.5) / (Math.PI / 2));
  const across = (x, y) => {
    if (kind === 'x') return [y + 0.2, y - 0.2];
    if (kind === 'y') return [x + 0.2, x - 0.2];
    const r = Math.hypot(x + 0.5, y - 0.5); // arcs about the tile's south-west corner
    return [r - 0.3, r - 0.7];
  };
  const track = (x, y) => {
    const u = along(x, y);
    let best = { d: 9, k: 0 };
    across(x, y).forEach((a, k) => {
      const wob = (vnoise(u * 3 + k * 5, k, 2, 3) - 0.5) * 0.05; // the line wanders
      const d = Math.abs(a + wob);
      if (d < best.d) best = { d, k };
    });
    const w = 0.014 + 0.02 * vnoise(u * 6 + best.k * 3, 4 + best.k, 1, 6); // its width varies
    const on = vnoise(u * 5 + best.k * 7, 9 + best.k, 3, 5) > 0.32; // and it breaks off
    return { d: best.d, w, on, u, k: best.k };
  };
  const m = mat((x, y) => {
    const t = track(x, y);
    const g = vnoise(t.u * 4 + t.k * 11, 17, 5, 4) > 0.82 && t.d < t.w * 0.35; // a gouge, here and there
    if (g) return gouge;
    return tint(scuff, 0.96 + vnoise(t.u * 40, t.d * 200, 2) * 0.08); // streaked along the drag
  }, { tag: 'floor', spec: 0.08 });
  return custom((x, y, z) => {
    const t = track(x, y);
    return Math.max(t.on ? t.d - t.w : 0.05, Math.abs(x) - 0.5, Math.abs(y) - 0.5, Math.abs(z - 0.002) - 0.002);
  }, [-0.5, -0.5, 0, 0.5, 0.5, 0.005], m);
}

// ---------------------------------------------------------------------------
// Supports: what buildings, terraces and raised streets stand on (a solid hill town, never
// floating). Every piece is one 40 px course (or two, for the arch) of one tile's face or a
// freestanding pier, so a scene stacks them from the ground up to any height; the kit's
// S.foundation() does the stacking.

/** Rough rubble stone in lime mortar: irregular blocks, wider joints, damp toward the foot. */
const rubbleMat = (seed = 5) => mat((x, y, z, lx, ly, lz, nx, ny) => {
  const u = Math.abs(ny) > Math.abs(nx) ? x : y;
  const row = Math.floor((z + 100) / 0.22), fz = ((z + 100) / 0.22) % 1;
  const off = hash3(row, 1, seed) * 0.9;
  const len = 0.28 + hash3(row, 2, seed) * 0.18;
  const bu = (u + 10 + off) / len, blk = Math.floor(bu), fu = bu - blk;
  const jointU = Math.min(fu, 1 - fu) * len < 0.03 + 0.015 * vnoise(u * 20, z * 20, seed);
  const jointZ = Math.min(fz, 1 - fz) * 0.22 < 0.025 + 0.012 * vnoise(u * 18, z * 9, seed + 3);
  const tone = hash3(blk, row, seed);
  let c = mix(hex('#b4a284'), hex('#cfbd9c'), tone);
  c = tint(c, 0.88 + fbm(u * 9, z * 9, seed, 2) * 0.2);
  if (jointU || jointZ) c = mix(c, hex('#8e8270'), 0.75);
  return c;
}, { tag: 'wall', spec: 0.03 });

/** One course (1 unit = 40 px) of rough rubble foundation, for under houses, yards and terraces. */
export function rubbleWall() {
  return boxAt(-0.5, -0.5, 0, 0.5, 0.5, 1, rubbleMat());
}

/** One course of a house's own plaster carried down to its foundations: weathered, damp and grimy toward the foot. */
export function baseWall(color, { window = false } = {}) {
  const pl = plaster(color, { axis: 'x' });
  const m = mat((x, y, z, lx, ly, lz, nx, ny, nz) => {
    const c = pl.color(x, y, z, lx, ly, lz, nx, ny, nz);
    const u = Math.abs(ny) > Math.abs(nx) ? x : y;
    const damp = Math.max(0, 0.55 - z) * 0.5 * (0.7 + 0.6 * vnoise(u * 6, z * 3, 7));
    let k = mix(c, hex('#8a8272'), damp);
    if (fbm(u * 3 + 11, z * 3, 5, 2) > 0.7) k = mix(k, hex('#c2b494'), 0.55); // plaster fallen, stone showing
    return k;
  }, { tag: 'wall', spec: 0.04 });
  const wall = boxAt(-0.5, -0.5, 0, 0.5, 0.5, 1, m);
  if (!window) return wall;
  const f = townWindow({ color: COLORS.cobalt, z0: 0.2, z1: 0.84, w: 0.32, plain: true, trim: '#f2ede2' });
  return union(subtract(wall, onFace(f.cut, 's'), m), ...f.parts.map((q) => onFace(q, 's')));
}

/**
 * The foot of a wall where it meets the ground: one course with a stepped footing, two offsets of
 * squared stone standing out from the face, so a wall reads as founded, not stopped.
 */
export function footingWall() {
  const st = rubbleMat(9);
  const ash = mat((x, y, z, lx, ly, lz, nx, ny) => {
    const u = Math.abs(ny) > Math.abs(nx) ? x : y;
    const bu = (u + 10) * 2.5, blk = Math.floor(bu), fu = bu - blk;
    const c = mix(hex('#c6b292'), hex('#d8c4a2'), hash3(blk, Math.floor(z * 4), 13));
    return tint(c, (Math.min(fu, 1 - fu) < 0.05 ? 0.72 : 1) * (0.9 + fbm(u * 8, z * 8, 3, 2) * 0.14));
  }, { tag: 'wall', spec: 0.04 });
  return union(
    boxAt(-0.5, -0.5, 0.4, 0.5, 0.5, 1, st),
    boxAt(-0.5, -0.5, 0.2, 0.58, 0.58, 0.4, ash, 0.015),
    boxAt(-0.5, -0.5, 0, 0.66, 0.66, 0.2, ash, 0.015),
  );
}

/**
 * Two courses (80 px) of ashlar with a round-headed arch through it: an arcade under a raised street
 * or a viaduct, the dark of the vault behind. Tiles side by side make a continuous arcade, each tile
 * one arch with half a pier at either end.
 */
export function archWall() {
  const st = mat((x, y, z, lx, ly, lz, nx, ny) => {
    const u = Math.abs(ny) > Math.abs(nx) ? x : y;
    const course = Math.floor((z + 100) / 0.4), off = course % 2 ? 0.5 : 0;
    const bu = (u + 10) * 2 + off, blk = Math.floor(bu), fu = bu - blk, fz = ((z + 100) / 0.4) % 1;
    const joint = Math.min(fu, 1 - fu) < 0.035 || Math.min(fz, 1 - fz) < 0.05;
    const c = mix(hex('#c8b090'), hex('#dcc6a2'), hash3(blk, course, 21));
    return tint(c, (joint ? 0.72 : 1) * (0.9 + fbm((u + 0.5) * 8, z * 8, 1, 3, 8) * 0.16));
  }, { tag: 'wall', spec: 0.04 });
  // (A cylinder turned by rx π/2 runs along −y, so its z-range is given negated.)
  const R = 0.34, spring = 1.05, lime = limestone('#e2d2b2', { tag: 'wall' });
  const along = (r, y0, y1, m) => place(cylinder(r, -y1, -y0, m), { at: [0, 0, spring], rx: PI / 2 });
  const opening = union(boxAt(-R, -0.4, -0.1, R, 0.7, spring, null), along(R, -0.4, 0.7, null));
  const wall = subtract(boxAt(-0.5, -0.5, 0, 0.5, 0.5, 2, st), opening, st);
  const ring = subtract(along(R + 0.1, 0.47, 0.53, lime), union(along(R, 0.4, 0.6, null), boxAt(-1, 0.4, -1, 1, 0.6, spring, null)), lime);
  const dark = mat((x, y, z) => mix(hex('#1a1820'), hex('#3a3440'), Math.max(0, Math.min(1, z / 1.4)) * 0.5), { tag: 'wall', spec: 0 });
  return union(wall, ring, boxAt(-R, -0.42, 0, R, -0.38, spring + R, dark));
}

/** A freestanding square pier course (40 px), for under a viaduct or an open raised walk; 'cap' adds its capital. */
export function pierCourse({ cap = false } = {}) {
  const st = rubbleMat(17);
  const parts = [boxAt(-0.24, -0.24, 0, 0.24, 0.24, 1, st, 0.02)];
  if (cap) parts.push(boxAt(-0.32, -0.32, 0.86, 0.32, 0.32, 1, limestone('#e2d2b2', { tag: 'wall' }), 0.02));
  return union(parts);
}

/** Dressed ashlar in 0.4 courses, as the retaining walls (arch.mjs retainingWall), on any face. */
const ashlarMat = (seed = 21, rustic = false) => mat((x, y, z, lx, ly, lz, nx, ny) => {
  const u = Math.abs(ny) > Math.abs(nx) ? x : y;
  const course = Math.floor((z + 100) / 0.4), off = course % 2 ? 0.5 : 0;
  const bu = (u + 10) * 2 + off, blk = Math.floor(bu), fu = bu - blk, fz = ((z + 100) / 0.4) % 1;
  const e = Math.min(Math.min(fu, 1 - fu) * 0.5, Math.min(fz, 1 - fz) * 0.4);
  const c = mix(hex('#c8b090'), hex('#dcc6a2'), hash3(blk, course, seed));
  // Rusticated: each block's face drafted back toward a deep V joint (the joint band wider, darker).
  const k = rustic ? (e < 0.03 ? 0.55 : e < 0.06 ? 0.8 : 1) : (e < 0.016 ? 0.72 : 1);
  return tint(c, k * (0.9 + fbm((u + 0.5) * 8, z * 8, 1, 3, 8) * 0.16));
}, { tag: 'wall', spec: 0.04 });
const coping = () => mat('#f4efe4', { tag: 'wall', spec: 0.08 }); // as the street parapets' caps (arch.mjs parapet)

/** A retaining wall's top course with its coping, which matches the street parapets: a white plastered cap proud of the face. */
export function retainCap(face = 's') {
  // A strip of wall along the tile's edge, so the top shows only as the coping (the street's floor is
  // the tile's top; a whole capped block would paint over it). One face per frame: an L on every tile
  // left a stub of the other face's coping at each tile's end.
  const st = ashlarMat(), cp = coping();
  return face === 's'
    ? union(boxAt(-0.5, 0.3, 0, 0.5, 0.5, 0.84, st), boxAt(-0.5, 0.26, 0.84, 0.5, 0.56, 1, cp, 0.02))
    : union(boxAt(0.3, -0.5, 0, 0.5, 0.5, 0.84, st), boxAt(0.26, -0.5, 0.84, 0.56, 0.5, 1, cp, 0.02));
}

/** The end of a retaining wall's run (at its east end, on the south face; at its south end, on the east face): a pier standing proud, capped. */
export function retainPier(face = 's') {
  const st = ashlarMat(33);
  const pier = face === 's' ? boxAt(0.18, -0.5, 0, 0.62, 0.62, 1, st, 0.015) : boxAt(-0.5, 0.18, 0, 0.62, 0.62, 1, st, 0.015);
  return union(boxAt(-0.5, -0.5, 0, 0.5, 0.5, 1, ashlarMat()), pier);
}

/** A rusticated plinth course: deep-jointed blocks at a house's foot, where its walls are carried down to the ground. */
export function rusticWall() {
  // The plinth's weathered top only as a strip along the face (the wall above sits on the rest).
  const st = ashlarMat(27, true), lime = limestone('#e2d2b2', { tag: 'wall' });
  return union(
    boxAt(-0.5, 0.2, 0, 0.5, 0.5, 0.92, st), boxAt(0.2, -0.5, 0, 0.5, 0.5, 0.92, st),
    boxAt(-0.5, 0.36, 0.92, 0.54, 0.54, 1, lime, 0.01), boxAt(0.36, -0.5, 0.92, 0.54, 0.54, 1, lime, 0.01),
  );
}

/**
 * A buttressed course of a tall retaining wall: the wall with a battered buttress at the tile's middle,
 * standing out further toward its foot. top: the buttress's sloped head (its top course).
 */
export function buttressWall(face = 's', { top = false } = {}) {
  const st = ashlarMat(), bt = ashlarMat(41);
  // A shallow pilaster-buttress: deep, battered buttresses broke up into the engine's 32 px columns.
  const out = (z) => 0.1 + (1 - z) * 0.03; // how far it stands proud at height z
  const b = custom((x, y, z) => {
    const u = face === 's' ? x : y, v = face === 's' ? y : x;
    const head = top ? 0.9 - (v - 0.5) * 2 : 9; // a short weathered head under the coping
    return Math.max(Math.abs(u) - 0.17, v - 0.5 - out(z), 0.3 - v, -z, z - 1, z - head);
  }, face === 's' ? [-0.18, 0.3, 0, 0.18, 0.65, 1] : [0.3, -0.18, 0, 0.65, 0.18, 1], bt);
  return union(boxAt(-0.5, -0.5, 0, 0.5, 0.5, 1, st), b);
}

/** Two courses (80 px) of a blind arcade: a round-headed arch recessed into the wall, not open, so a tall wall reads built, not dammed. */
export function blindArcade(face = 's') {
  const st = ashlarMat(), lime = limestone('#e2d2b2', { tag: 'wall' });
  const R = 0.34, spring = 1.05, d = 0.12; // recess depth
  const shape = (x, y, z) => {
    const u = face === 's' ? x : y, v = face === 's' ? y : x;
    const inArch = z < spring ? Math.abs(u) - R : Math.hypot(u, z - spring) - R;
    return Math.max(inArch, 0.5 - d - v - 0.001, -z + 0.05);
  };
  const wall = custom((x, y, z) => Math.max(Math.abs(x) - 0.5, Math.abs(y) - 0.5, -z, z - 2, -shape(x, y, z)), [-0.5, -0.5, 0, 0.5, 0.5, 2], st);
  const back = mat((x, y, z) => tint(hex('#b8a486'), 0.75 + fbm(x * 8, z * 8, 2, 2) * 0.15), { tag: 'wall', spec: 0.02 });
  const ring = custom((x, y, z) => {
    const u = face === 's' ? x : y, v = face === 's' ? y : x;
    return Math.max(Math.abs(Math.hypot(u, z - spring) - R - 0.06) - 0.06, spring - z, Math.abs(v - 0.49) - 0.02);
  }, [-0.6, -0.6, spring - 0.05, 0.6, 0.6, spring + 0.6], lime);
  const recessBack = face === 's' ? boxAt(-R, 0.5 - d - 0.02, 0.05, R, 0.5 - d, spring + R, back) : boxAt(0.5 - d - 0.02, -R, 0.05, 0.5 - d, R, spring + R, back);
  return union(wall, ring, intersect(recessBack, custom((x, y, z) => { const u = face === 's' ? x : y; return z < spring ? Math.abs(u) - R : Math.hypot(u, z - spring) - R; }, [-0.6, -0.6, 0, 0.6, 0.6, 2], back)));
}
