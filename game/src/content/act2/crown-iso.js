// The Crown in the isometric view (map: crown.js, 24 × 16). The houses, lamps,
// benches and pots are crown.js's own layout calls replayed with the town kit
// (../iso-kit.js); this file adds what the SNES layers can't say: the blocks'
// depths and heights, the landmarks (act2_landmarks), and the drop to the
// south.
//
// Heights (px): the plaza at 0; the houses two storeys (192); the Archive
// under the Blue Dome two storeys, the dome on its flat roof; the roofs of
// the town below the parapet at -80; the stair down at x11-12.

import { isoScene, STOREY } from '../iso-kit.js';
import { stairWell, townBlocks, townSlope, underpin, ISLAND_SKY, splitAround } from './iso-edges.js';
import { composeCrown, CROWN_MOON_EYES } from './crown.js';

const W = 24;
const LM = 'act2_landmarks';

// Wall faces at the given tiles and height, for a landmark front to replace.
const isFace = (d, tiles, z) => d.layer === 0.1 && d.z === z && tiles.some(([x, y]) => d.x === x + 0.5 && d.y === y + 0.5);

function build(g) {
  const S = isoScene();
  const { calls } = composeCrown(g);

  // ---- The plaza, and behind the north buildings the roofs of the far side, lower down.
  S.floor(0, 7, W, 7, { kind: 'pave' });
  // The moon-eye studs in the paving. (Act 3 lights them at dusk with its own
  // patches, so the lit frame, town:pave_moon_eye_lit, is Act 3's iso hook to place.)
  for (const [x, y] of CROWN_MOON_EYES) S.add('town', 'pave_moon_eye', x, y, 0, 1, 1, 0);
  S.lowRoofs(0, 0, W, { z: -40 });

  // ---- The north edge: the small houses and the Clockmaker's (crown.js's house() calls).
  // The Clockmaker's (x9) is dressed (grand): the story points there.
  S.replay(calls.filter((c) => c.fn === 'house'), (c) => (c.args[0] === 9 ? { roof: 'hip', grand: true } : { roof: 'flat' }));
  // The Bell Tower (x2-7, rows 3-6), its door on row 6.
  S.prop(LM, 'bell_tower', 2, 3, 0, 6, 4);
  // The Archive under the Blue Dome: a deep two-storey block (x15-22, rows 0-6), the dome on its roof.
  S.house(15, 0, 8, 7, { front: '#w#__#w#', upper: '#w#ww#w#', plaster: 'white', roof: 'flat' });
  S.prop(LM, 'blue_dome', 16, 0, 2 * STOREY, 6, 6);
  S.prop(LM, 'dome_door', 18, 6, 0, 2, 1);
  // The Clockmaker's window and fascia (x10-11 on row 6) and his hanging sign.
  S.prop(LM, 'clockshop_front', 10, 6, 0, 2, 1);
  S.prop(LM, 'clock_sign', 13, 7, 0);

  // ---- The sundial.
  S.prop(LM, 'sundial', 11, 9, 0, 2, 2);

  // ---- The south parapet over all of Tessel, the stair down cut through it at x11-12.
  for (let x = 0; x < W; x++) {
    if (x === 11 || x === 12) continue;
    S.column(x, 14, -120, [['retain_s', 40], ['retain_s', 40], ['retain_s', 40]], x === W - 1 ? [['retain_e', 40], ['retain_e', 40], ['retain_e', 40]] : [], ['pave_nw', 0]);
    S.prop('cistern', x === 10 || x === 13 ? 'parapet_pier' : 'parapet_x_n', x, 14, 0);
  }
  S.lowRoofs(0, 15, W, { z: -80, skip: [11, 12] });
  // The plaza's east edge: its retaining wall down to the roofs below (the art review).
  for (let y = 7; y <= 13; y++) S.column(W - 1, y, -120, [], [['retain_e', 40], ['retain_e', 40], ['retain_e', 40]], null);
  stairWell(S, { xs: [11, 12], rows: [[14, 0], [15, -40]] });
  for (const x of [11, 12]) { S.stairs(x, 14, { dir: 'down', z: 0 }); S.stairs(x, 15, { dir: 'down', z: -40 }); }

  // ---- Lamps, benches, pots (crown.js's own calls).
  S.replay(calls.filter((c) => c.fn !== 'house'));

  // The landmark fronts replace the town kit's ground-storey faces where they stand.
  const fronts = [[10, 6], [11, 6], [18, 6], [19, 6]];
  // A click on the tower goes to its door hotspot, which the tower's piece covers.
  // (Act 4 swaps Act 2's 'tower_door' for its own while Act 4 runs.)
  const flag = (f) => !!(g && g.flag && g.flag(f));
  const door = flag('act4.started') && !flag('act5.started') && !flag('epilogue') ? 'tower_door_a4' : 'tower_door';
  // Foundations down the map's east edge to the ground in front, so nothing there hangs in mid-air.
  underpin(S, { W, H: 16, floor: -104 });
  const list = S.done().map((d) => (d.s === LM && d.f === 'bell_tower' ? { ...d, pick: door } : d));
  return { S, list: list.filter((d) => !isFace(d, fronts, 0)) };
}


// What lies around the map, beyond its edges (iso.backdrop: drawn behind the scene, takes no
// clicks, doesn't move the camera's bounds), with the sea and sky behind it all (iso.sky).
function backdrop() {
  const B = isoScene();
  // The summit: under the lower houses in the map's first and last rows, and the town falling
  // away on every side.
  townBlocks(B, { x0: 0, x1: W - 1, y0: 0, y1: 1, zTop: -100 });
  townBlocks(B, { x0: 0, x1: W - 1, y0: 15, y1: 16, zTop: -140 });
  townSlope(B, { x0: -10, x1: W + 9, yNear: -1, yFar: -12, zNear: -200, rise: -96 });
  townSlope(B, { x0: -10, x1: W + 9, yNear: 17, yFar: 30, zNear: -220, rise: -96 });
  // East: the nearest houses' roofs meet the plaza's edge (rows 6-15), as on Lamp Street (the art
  // review); beyond them, and along the houses' row, the town falls away.
  townBlocks(B, { x0: W, x1: W + 1, y0: 6, y1: 15, zTop: 0 });
  townBlocks(B, { x0: W, x1: W + 1, y0: 0, y1: 5, zTop: -120 });
  townBlocks(B, { x0: W + 2, x1: W + 9, y0: 0, y1: 16, zTop: -120 });
  townBlocks(B, { x0: -10, x1: -1, y0: 0, y1: 16, zTop: -120 });
  return B.done();
}
const around = splitAround(backdrop(), W, 16);
const base = build(null);
// The surroundings: the town east and south of the map in front of it (iso.front), the rest behind.
export const crownIso = { scene: (g) => build(g).list, floor: base.S.floorHeight(0), follows: [], sky: ISLAND_SKY, backdrop: () => around.back, front: () => around.front };
