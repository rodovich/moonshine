// Fountain Square in the isometric view (map: square.js, 24 × 18). The houses
// along the north and the lamps are square.js's own layout calls replayed with
// the town kit (../iso-kit.js); this file adds the arch through to the Steps,
// the landmarks (act2_landmarks: the Fountain, the Shop window, the Mayor's
// door, the stalls, the café, the Mayor's crate), and the drop to the south
// with the stair down to the Bilge.
//
// Heights (px): the square at 0; the houses one storey (96) plus the roof; the
// roofs below the south edge at -80; the stair down at x11-12.

import { isoScene } from '../iso-kit.js';
import { stairWell, townBlocks, townSlope, ISLAND_SKY, splitAround } from './iso-edges.js';
import { composeSquare } from './square.js';

const W = 24;
const LM = 'act2_landmarks';

// What the SNES house() calls can't say, by the house's west column.
const HOUSE_ISO = {
  0: { roof: 'hip' }, // the Shop
  8: {},
  13: {},
  16: { roof: 'hip', grand: true }, // the Mayor's office (dressed: the story points here)
};

// Wall faces at the given tiles and height, for a landmark front to replace.
const isFace = (d, tiles, z) => d.layer === 0.1 && d.z === z && tiles.some(([x, y]) => d.x === x + 0.5 && d.y === y + 0.5);

function build(g) {
  const S = isoScene();
  const { calls } = composeSquare(g);
  const flag = (f) => !!(g && g.flag && g.flag(f));

  // ---- The square, and the shaded way through the arch to the Steps (x11-12, rows 0-3).
  S.floor(0, 4, W, 12, { kind: 'pave' });

  // ---- North: the Shop, a house, the Mayor's office (square.js's calls), the lamps.
  // The block east of the passage (x13-15, the SNES map's third house) is a walled garden in the
  // isometric view: from the Square any house there stands directly in front of the passage's far
  // end on screen and would hide the arch, the piano wedged in it, and the exit row.
  const east = calls.find((c) => c.fn === 'house' && c.args[0] === 13);
  S.replay(calls.filter((c) => c !== east), (c) => (c.fn === 'house' ? HOUSE_ISO[c.args[0]] : {}));
  // The arch (x11-12), where the SNES map has it, and while the piano is wedged in it, the piano
  // exactly on the tiles the game treats as solid (the piano_arch object, rows 0-1), so nothing
  // walkable is drawn over and nothing solid is drawn as empty (client request). Clicks on the
  // drawing reach the object. The arch is its arched face alone, standing just past the map's top
  // edge (row -1, the Steps' side of the exit row), so nothing on the map is hidden behind it.
  for (const x of [11, 12]) S.column(x, -1, 0, [['w_ochre_s_arch', 96]], [], ['roof_ochre', 96]);
  if (!flag('piano.slid')) S.add('piano', 'piano_back', 11, 0, 0, 2, 2, 1);
  S.floor(11, 0, 2, 4, { kind: 'pave_shade' });
  // The garden (solid on the map): a low wall round it, and pots in it (nothing tall: a tree there hid the arch).
  for (let y = 0; y <= 3; y++) for (let x = 13; x <= 15; x++) S.column(x, y, 0, y === 3 ? [['retain_s', 16]] : [], [], ['yard_1', 16]);
  for (let x = 13; x <= 15; x++) S.prop('cistern', 'parapet_x_n', x, 3, 16);
  S.pot(13, 0, 'pot_bay', 16); S.pot(15, 2, 'pot_geranium', 16); S.pot(13, 2, 'pot_geranium', 16);
  // The Shop window (the straw hat, then the Keeper's telescope), and the Mayor's door and plaque.
  S.prop(LM, flag('window.telescope') ? 'shopfront_scope' : 'shopfront_hat', 6, 3, 0, 2, 1);
  S.prop(LM, 'mayor_front', 19, 3, 0, 2, 1);

  // ---- The Fountain of the Fish (the fish itself is the 'fish' entity, drawn by its own sheet).
  S.prop(LM, 'fountain', 10, 7, 0, 4, 4);

  // ---- Market stalls, the café, the Mayor's crate.
  S.prop(LM, 'stall', 1, 12, 0, 2, 2); S.prop(LM, 'stall', 4, 12, 0, 2, 2);
  for (const x of [19, 22]) {
    S.prop(LM, 'cafe_chair', x, 12, 0);
    S.prop(LM, 'cafe_table', x, 13, 0);
    S.prop(LM, 'cafe_chair_back', x, 14, 0);
  }
  S.prop(LM, 'mayor_crate', 8, 11, 0);

  // ---- South: the edge over the roofs below, the stair down to the Bilge at x11-12.
  for (let x = 0; x < W; x++) {
    if (x === 11 || x === 12) continue;
    S.column(x, 16, -120, [['retain_s', 40], ['retain_s', 40], ['retain_s', 40]], x === W - 1 ? [['retain_e', 40], ['retain_e', 40], ['retain_e', 40]] : [], ['pave_nw', 0]);
    S.prop('cistern', x === 10 || x === 13 ? 'parapet_pier' : 'parapet_x_n', x, 16, 0);
  }
  S.lowRoofs(0, 17, W, { z: -80, skip: [11, 12] });
  stairWell(S, { xs: [11, 12], rows: [[16, 0], [17, -40]] });
  for (const x of [11, 12]) { S.stairs(x, 16, { dir: 'down', z: 0 }); S.stairs(x, 17, { dir: 'down', z: -40 }); }

  // The landmark fronts replace the town kit's faces where they stand.
  const fronts = [[6, 3], [7, 3], [19, 3], [20, 3]];
  const list = S.done().filter((d) => !isFace(d, fronts, 0)).map((d) => (d.s === 'piano' ? { ...d, pick: 'piano_arch' } : d));
  return { S, list };
}


// What lies around the map, beyond its edges (iso.backdrop: drawn behind the scene, takes no
// clicks, doesn't move the camera's bounds), with the sea and sky behind it all (iso.sky).
function backdrop() {
  const B = isoScene();
  // Under the lower houses in the map's last row, and the town below toward the Bilge.
  townBlocks(B, { x0: 0, x1: W - 1, y0: 17, y1: 18, zTop: -140 });
  townSlope(B, { x0: -10, x1: W + 9, yNear: 19, yFar: 32, zNear: -200, rise: -96 });
  // North: the town rising behind the Square, up toward the Crown and the Steps, row above row.
  townSlope(B, { x0: -10, x1: W + 9, yNear: -1, yFar: -16, zNear: 288 });
  // East and west: the houses round the Square, then the town.
  // East, beside the street: the town's roofs level with it, so they meet the street's edge (the
  // art review: houses rise to meet it, not past it); along the row of houses, houses as tall.
  townBlocks(B, { x0: W, x1: W + 9, y0: 0, y1: 3, zTop: 192 });
  townBlocks(B, { x0: W, x1: W + 9, y0: 4, y1: 18, zTop: 0 });
  townBlocks(B, { x0: -10, x1: -1, y0: 0, y1: 18, zTop: 192 });
  return B.done();
}
const around = splitAround(backdrop(), W, 18);
const base = build(null);
// follows: the flags this scene shows (none: the Square's own map doesn't change in Act 2).
// hide: the wedged piano's own sprite, while the scene draws it at the passage's mouth.
// The surroundings: the town east and south of the map in front of it (iso.front), the rest behind.
export const squareIso = { scene: (g) => build(g).list, floor: base.S.floorHeight(0), follows: [], sky: ISLAND_SKY, backdrop: () => around.back, front: () => around.front, hide: (g) => (g && g.flag && g.flag('piano.slid') ? [] : ['piano_arch']) };
