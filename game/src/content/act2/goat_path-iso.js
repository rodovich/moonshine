// The Goat Path in the isometric view (map: goat_path.js, 16 × 42): the cliff
// path down the back of the island, from Lamp Street's west gate (top right)
// to the Bilge's west quay (bottom right). The ground is the art's `goatpath`
// sheet: the whole hillside rendered as one piece (iso-art/models/goatpath.mjs,
// shaped from GOAT_LAYOUT below) and cut into one floor piece per tile, so the
// rock, the path, the scree and the plants have no joins. Every piece is a floor:
// the art keeps the ground in front of any place Cheryl stands below her feet.
// Past the map's edges the same ground, the sea and the quay are the backdrop.
//
// Heights (px): the top leg at 800; down to the Bilge's quay (rows 39-41) at
// 0; the sea at -40.

import { isoScene } from '../iso-kit.js';
import { GOAT_PATH } from './goat_path.js';

const H2 = 'act2_harbor';
const GP = 'goatpath';
const { PATH, STEPS, W, H } = GOAT_PATH;
const inRect = ([x0, y0, x1, y1], x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const isPath = (x, y) => PATH.some((r) => inRect(r, x, y));
const stepRect = (x, y) => STEPS.find((r) => inRect(r, x, y));
const SEA = -40;

// The path's height at each walkable tile: walk the path's rectangles top to
// bottom; legs are level, steps drop 40 px a row (the high edge of the tile).
function pathHeights() {
  const z = new Map();
  let level = 800;
  for (const r of PATH) {
    const s = STEPS.find((q) => q[0] === r[0] && q[1] === r[1] && q[2] === r[2] && q[3] === r[3]);
    for (let y = r[1]; y <= r[3]; y++) for (let x = r[0]; x <= r[2]; x++) {
      if (z.has(`${x},${y}`)) continue;
      z.set(`${x},${y}`, s ? level - (y - r[1]) * 40 : level);
    }
    if (s) level -= (r[3] - r[1] + 1) * 40;
  }
  // The last stretch is the Bilge's quay.
  for (let y = 39; y <= 41; y++) for (let x = 2; x <= 15; x++) z.set(`${x},${y}`, 0);
  return z;
}
const PZ = pathHeights();

/**
 * The layout the art's terrain (iso-art/models/goatpath.mjs) is modeled on: which tiles
 * are path, steps, the quay, Mott's yard, the viewpoint ledge, the cave, and their heights.
 * top: a walkable tile's height at its north edge (a step tile drops 40 px across it);
 * floor: where characters stand.
 */
export const GOAT_LAYOUT = {
  W, H, SEA: -40, PATH, STEPS,
  top: PZ,
  floor: (x, y) => { const z = PZ.get(`${x},${y}`); return z == null ? null : stepRect(x, y) ? z - 20 : z; },
  isPath, isStep: (x, y) => isPath(x, y) && !!stepRect(x, y),
  isQuay: (x, y) => y >= 39 && y <= 41 && x >= 9,
  YARD: [2, 12, 8, 15], VIEW: [[1, 21], [1, 22]], CAVE: [1, 37], SHACK: [2, 12, 4, 4], JUGS: [7, 14, 2, 1],
  /**
   * Every screen box the camera can show, in screen px from the world origin (tile (0, 0)'s
   * north corner at z 0): the engine keeps the camera within 480 px left and 160 px right of
   * Cheryl, 360 px above and 140 px below her (iso/view.js, clampCamera), so from each place
   * she can stand (and halfway between) the view is within these. Padded by `pad`.
   */
  views(pad = 0) {
    const out = [];
    const at = (x, y, z) => { const sx = (x - y) * 32, sy = (x + y) * 16 - z; out.push([sx - 480 - pad, sy - 360 - pad, sx + 480 + pad, sy + 340 + pad]); };
    for (const [k] of PZ) {
      const [x, y] = k.split(',').map(Number);
      const z = GOAT_LAYOUT.floor(x, y);
      at(x + 0.5, y + 0.5, z);
      for (const [dx, dy] of [[1, 0], [0, 1]]) { const z2 = GOAT_LAYOUT.floor(x + dx, y + dy); if (z2 != null) at(x + 0.5 + dx / 2, y + 0.5 + dy / 2, (z + z2) / 2); }
    }
    return out;
  },
};

const isQuay = GOAT_LAYOUT.isQuay;
const water = (x, y) => `water_p${(((x % 4) + 4) % 4) + (((y % 4) + 4) % 4) * 4}`;

function build() {
  const S = isoScene();
  // The ground: one piece per map tile, all floors (just above the quay's paving, which they leave open).
  // (On the quay the piece goes under the Bilge's paving.)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) S.add(GP, `t_${x}_${y}`, x, y, 0, 1, 1, isQuay(x, y) ? -0.01 : 0.01);
  // Where people stand (a step tile at its middle); the quay is the Bilge's paving.
  for (const [k] of PZ) {
    const [x, y] = k.split(',').map(Number);
    S.floor(x, y, 1, 1, { z: GOAT_LAYOUT.floor(x, y), kind: isQuay(x, y) ? 'pave' : 'none' });
  }
  // Mott's shack and yard, the jugs; the rail down the steps by the drop and round the viewpoint.
  S.prop(H2, 'mott_shack', 2, 12, 520, 4, 4);
  S.prop(H2, 'jugs', 7, 14, 520, 2, 1);
  for (let y = 18; y <= 21; y++) S.prop(H2, 'rail_y', 1.62, y, GOAT_LAYOUT.floor(2, y) - 4);
  S.prop(H2, 'rail_post', 1, 21, 360); S.prop(H2, 'rail_x', 1, 22, 360);
  // The sea cave's mouth at the waterline (in the ground's own rock), the tide running in and out.
  S.add(GP, 'cave', 1, 37, 0, 1, 1, 0.02);
  return S;
}

// Past the edges: the sea (under the ground, which covers it where it stands above the water),
// the quay going on east to the Bilge, and the ground's own off-map chunks.
function backdrop(g, kit) {
  const list = [];
  const views = GOAT_LAYOUT.views(64);
  const seen = (x, y, z) => {
    const sx = (x - y) * 32, sy = (x + y + 1) * 16 - z;
    return views.some((r) => sx > r[0] && sx < r[2] && sy > r[1] && sy < r[3]);
  };
  for (let y = -40; y < 70; y++) for (let x = -50; x < 50; x++) {
    if (isQuay(x, y) && x >= W && seen(x, y, 0)) {
      kit.add(list, 'town', `pave${(x + y) % 3 ? '' : '2'}_${y % 2 ? 's' : 'n'}${x % 2 ? 'e' : 'w'}`, x, y, 0, 1, 1, 0);
      // The quay's wall down to the sea along its south edge, past the map as on it.
      if (!isQuay(x, y + 1)) kit.column(list, 'town', x, y, SEA, [['quay_s', 40]], [], null);
      continue;
    }
    if (x >= 3 && y < 38) continue; // the island: always under its ground
    // (Under the quay too: its stone hides the water, except at the hairline where the quay
    // wall's foot meets the sea, which would otherwise show the sky.)
    if (seen(x, y, SEA)) kit.add(list, 'town', water(x, y), x, y, SEA, 1, 1, 0);
  }
  for (const f of BACK) {
    kit.add(list, GP, f, 60, 60, 0, 1, 1, 0.01);
    kit.add(list, GP, `bq${f.slice(1)}`, -60, -60, 0, 1, 1, 0); // the quay's stone under its paving
  }
  return list;
}
// The ground's off-map chunks (named by 128 px screen chunk; see iso-art/sheets/goatpath.mjs).
const BACK = (() => {
  const rects = GOAT_LAYOUT.views(24), out = [];
  const x0 = Math.floor(Math.min(...rects.map((r) => r[0])) / 128), x1 = Math.ceil(Math.max(...rects.map((r) => r[2])) / 128);
  const y0 = Math.floor(Math.min(...rects.map((r) => r[1])) / 128), y1 = Math.ceil(Math.max(...rects.map((r) => r[3])) / 128);
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const a = [i * 128, j * 128, (i + 1) * 128, (j + 1) * 128];
    if (rects.some((r) => r[0] < a[2] && r[2] > a[0] && r[1] < a[3] && r[3] > a[1])) out.push(`b_${i}_${j}`);
  }
  return out;
})();

const base = build();
const list = base.done().filter((d) => d.f !== 'none');
// follows: the Goat Path doesn't change in Act 2 (Act 4's low tide at the cave falls back to the converter).
export const goatPathIso = {
  scene: () => list, floor: base.floorHeight(0), follows: [],
  backdrop, sky: ['#2c6878', '#24586a'],
};
