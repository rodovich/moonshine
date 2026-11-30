// The Bilge in the isometric view (map: bilge.js, 32 × 16): houses along the
// north quay with the stair up to Fountain Square, the fish stalls, the canal
// with its stepped bridge and the Water Stairs walking down into it, and the
// south quay, flooded ankle-deep at its west end where the Goat Path comes
// down. The houses are bilge.js's own house() calls (deepened into the hill);
// the rest is the town kit (../iso-kit.js) and the harbor sheet (act2_harbor).
//
// Heights (px): both quays at 0; the canal at -40; the bridge's deck at 20;
// the stair up to the Square climbs 40 a row to 160 at row 0.

import { isoScene } from '../iso-kit.js';
import { townBlocks, townSlope, underpin, ISLAND_SKY, splitAround } from './iso-edges.js';
import { composeBilge, BILGE_LAYOUT } from './bilge.js';

const W = 32;
const H2 = 'act2_harbor';
const PLASTER = { white_sage: 'sage', sky: 'sky', ochre: 'ochre', rose: 'rose' };
const { STALLS, POSTS } = BILGE_LAYOUT;
// The canal's water stands 24 px below the quays (as the Water Stairs' art has it); the quay
// walls go down to BED, 40 px below.
const CANAL = -24;
const BED = -40;

function build() {
  const S = isoScene();
  const { calls } = composeBilge();

  // ---- The quays: north (rows 4-6), south (rows 11-13).
  S.floor(0, 4, W, 3, { kind: 'pave' });
  S.floor(0, 11, W, 3, { kind: 'pave' });

  // ---- North: the houses along the quay, deepened back into the hill (rows 0-3), and the stair up.
  for (const c of calls.filter((c) => c.fn === 'house')) {
    const [x0, , { top, palette }] = c.args;
    // The house just east of the stair is a single storey, so the stair's upper flight and its top
    // (the exit row) show over it from the quay (the click playtest).
    const low = x0 === 13;
    S.house(x0, 0, top.length, 4, { front: top, upper: low ? [] : top.replace(/D/g, 'w'), storeys: low ? 1 : undefined, plaster: PLASTER[palette] || 'white', roof: 'flat' });
  }
  for (let y = 0; y <= 3; y++) for (const x of [11, 12]) S.stairs(x, y, { dir: 'down', z: (4 - y) * 40 });
  // At the stair's top, past the map's edge: a landing and an arch through to the Square, so the
  // way up reads as a way up.
  for (const x of [11, 12]) {
    S.column(x, -1, 0, [], [], ['pave_nw', 160]);
    S.column(x, -2, 160, [['w_ochre_s_arch', 96]], [], ['roof_ochre', 256]);
  }

  // ---- The fish stalls, their awnings in their own colors; the mooring posts.
  // Each stall in two pieces, the table on its front row and the awning open beneath, so the
  // Fishmonger between the stalls shows (not as a see-through ghost behind a solid stall).
  ['fish_stall', 'fish_stall_blue', 'fish_stall_green'].forEach((f, i) => {
    S.prop(H2, `${f}_table`, STALLS[i], 5, 0, 2, 1);
    S.prop(H2, `${f}_awning_front`, STALLS[i], 5, 0, 2, 1); // over the table's row only: row 4 between the stalls stays open
  });
  for (const [x, y] of POSTS) S.prop('town', 'mooring_post', x, y, 0);

  // ---- The canal (rows 8-9) between its banks (rows 7, 10).
  for (let x = 0; x < W; x++) {
    if (x < 22 || x > 25) { S.column(x, 7, BED, [['quay_s', 40]], [], ['pave_nw', 0]); S.prop('town', 'lip_x', x, 7, 0); }
    else S.add('town', 'water_n', x, 7, CANAL, 1, 1, 0); // the canal comes up under the Water Stairs
    // Things on the canal (the Boatman in his boat) float at the water's level.
    if (x < 12 || x > 13) S.floor(x, 8, 1, 2, { z: CANAL, kind: 'none' });
    S.add('town', 'water_n', x, 8, CANAL, 1, 1, 0); // along the north quay wall: its shadow and reflection
    S.add('town', 'water', x, 9, CANAL, 1, 1, 0);
    S.column(x, 10, BED, [], [], ['pave_nw', 0]);
  }
  // The stepped bridge (x12-13); the deck stands a little above the quays.
  for (const x of [12, 13]) for (let y = 7; y <= 10; y++) S.floor(x, y, 1, 1, { z: y === 8 || y === 9 ? 20 : 0, kind: 'none' });
  S.prop('town', 'bridge_y', 12, 7, BED, 2, 4);
  // The Water Stairs (x22-25): broad steps down from the north quay into the canal and on under it.
  S.add(H2, 'wstairs_top', 22, 6, 0, 4, 1, 0.3);
  S.add(H2, 'wstairs_wet', 22, 7, 0, 4, 1, 0.3);
  // Two moored canal boats (the Boatman's own boat comes with him, on his sheet).
  S.prop(H2, 'canal_boat_blue', 4, 8, CANAL, 2, 1);
  S.prop(H2, 'canal_boat_green', 19, 8, CANAL, 2, 1);
  // The sign east to the Harbor, on the south bank, two tiles short of the quay's tip, so it
  // doesn't stand over the way through to the Harbor (x31) and take the clicks meant for it.
  S.prop(H2, 'sign_harbor', 27, 10, 0, 3, 1);

  // ---- The south quay's west end, flooded ankle-deep (x0-5, rows 11-12), lapping onto x6.
  for (let y = 11; y <= 12; y++) {
    for (let x = 0; x <= 5; x++) S.add(H2, 'flood', x, y, 0, 1, 1, 0);
    S.add(H2, 'flood_edge_e', 6, y, 0, 1, 1, 0);
  }

  // ---- South: the edge over the roofs below.
  for (let x = 0; x < W; x++) {
    S.column(x, 14, -120, [['retain_s', 40], ['retain_s', 40], ['retain_s', 40]], x === W - 1 ? [['retain_e', 40], ['retain_e', 40], ['retain_e', 40]] : [], ['pave_nw', 0]);
    S.prop('cistern', 'parapet_x_n', x, 14, 0); // on the quay's side of its tile
  }
  S.lowRoofs(0, 15, W, { z: -80 });
  // Foundations down the map's east edge to the ground in front, so nothing there hangs in mid-air.
  underpin(S, { W, H: 16, floor: -40 });
  return S;
}

const base = build();

// The Bilge's tile (x, y) is the Goat Path's (x + 15, y + 28): its south quay (rows 11-13) is the
// Goat Path's last stretch (rows 39-41) coming in from the west.
export const GOAT_OFFSET = [15, 28];
/**
 * The screen chunks (128 px, from the Bilge's world origin) of the west backdrop, named `i_j`:
 * every chunk the camera can show (it stays within 480 px left and 160 right of Cheryl, 360
 * above and 140 below), from every tile of the map. Shared with iso-art/sheets/bilgehill.mjs.
 */
export const BILGE_WEST_CHUNKS = (() => {
  const rects = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < W; x++) {
    const z = base.floorHeight(0)(x, y), sx = (x - y) * 32, sy = (x + y + 1) * 16 - z;
    rects.push([sx - 504, sy - 384, sx + 504, sy + 364]);
  }
  const out = [];
  const lo = (k) => Math.floor(Math.min(...rects.map((r) => r[k])) / 128), hi = (k) => Math.ceil(Math.max(...rects.map((r) => r[k])) / 128);
  for (let j = lo(1); j < hi(3); j++) for (let i = lo(0); i < hi(2); i++) {
    const a = [i * 128, j * 128, (i + 1) * 128, (j + 1) * 128];
    // Only where ground west of the map (x < 0) can show: tile (-1, -16), the furthest north the
    // camera reaches, stands at screen x 480.
    if (a[0] > 512) continue;
    if (rects.some((r) => r[0] < a[2] && r[2] > a[0] && r[1] < a[3] && r[3] > a[1])) out.push(`${i}_${j}`);
  }
  return out;
})();

// What lies around the map, beyond its edges (iso.backdrop: drawn behind the scene, takes no
// clicks, doesn't move the camera's bounds), with the sea and sky behind it all (iso.sky).
function backdrop() {
  const B = isoScene();
  // Under the lower houses in the map's last row, and the town below.
  townBlocks(B, { x0: 0, x1: W - 1, y0: 15, y1: 16, zTop: -140 });
  townSlope(B, { x0: 0, x1: W + 9, yNear: 17, yFar: 30, zNear: -200, rise: -96 });
  // North: the town rising toward the Square, row above row.
  townSlope(B, { x0: 0, x1: W + 9, yNear: -1, yFar: -16, zNear: 288 });
  // East, toward the Harbor.
  // East, beside the street: the town's roofs level with it, so they meet the street's edge (the
  // art review: houses rise to meet it, not past it); along the row of houses, houses as tall.
  townBlocks(B, { x0: W, x1: W + 9, y0: 0, y1: 3, zTop: 192 });
  townBlocks(B, { x0: W, x1: W + 9, y0: 4, y1: 16, zTop: 0 });
  // West: the foot of the Goat Path's cliff and the sea round it, rendered as one piece of ground
  // (sheet bilgehill: the Goat Path's own hillside seen from here, iso-art/models/goatpath.mjs),
  // cut into 128 px screen chunks all anchored at tile (-60, -60) so they go down first; under
  // them, the quay's stone (bq_*, at (-61, -61)); over them, the Goat Path's quay paving coming
  // in along rows 11-13 and the sea cave's tide.
  for (const n of BILGE_WEST_CHUNKS) {
    B.add('bilgehill', `bq_${n}`, -61, -61, 0, 1, 1, 0);
    B.add('bilgehill', `w_${n}`, -60, -60, 0, 1, 1, 0);
  }
  B.floor(-6, 11, 6, 3, { kind: 'pave', walk: false });
  for (let x = -6; x <= -1; x++) B.column(x, 13, -40, [['quay_s', 40]], [], null); // its wall down to the sea
  B.add('goatpath', 'cave', 1 - GOAT_OFFSET[0], 37 - GOAT_OFFSET[1], 0, 1, 1, 0.02); // the Goat Path's (1, 37)
  return B.done();
}
const around = splitAround(backdrop(), W, 16);
const list = base.done().filter((d) => d.f !== 'none');
// follows: the Bilge doesn't change in Act 2 (Act 4's flood stages and dry Bilge fall back to the converter).
// The surroundings: the town east and south of the map in front of it (iso.front), the rest behind.
// footprints: the HARBOR sign's clickable tiles where the iso view draws it (x27-29), off the quay's
// tip by the exit to the Harbor; the SNES map keeps it at x29-31. The canal's last stretch (canal_26)
// takes clicks on its water only (rows 7-9), so a click on the bank at the tip walks to the exit.
export const bilgeIso = { footprints: { sign_harbor: { x: 27 }, canal_26: { h: 3 } }, scene: () => list, floor: base.floorHeight(0), follows: [], sky: ISLAND_SKY, backdrop: () => around.back, front: () => around.front };
