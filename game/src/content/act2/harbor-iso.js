// The Harbor in the isometric view (map: harbor.js, 32 × 14): the quay under
// the headland, the harbor-front terrace, the lighthouse on its rock, Mott's
// ferry alongside, and the sea. Pieces from the town kit (../iso-kit.js) and
// the art task's harbor sheet (act2_harbor).
//
// Heights (px): the quay at 0; the sea at -40; the headland's rock rising
// behind the terrace to 240.

import { isoScene } from '../iso-kit.js';
import { rockBeyond, seaBeyond, townBlocks, underpin, ISLAND_SKY, splitAround } from './iso-edges.js';

const W = 32;
const H2 = 'act2_harbor';
const DOORS = { 6: 'locked', 12: 'office', 18: 'locked' };
const SEA = -40;

function build() {
  const S = isoScene();

  // ---- The quay (rows 4-8), and the lighthouse's doorstep (27-28, 3).
  S.floor(0, 4, W, 5, { kind: 'pave' });
  S.floor(27, 3, 2, 1, { kind: 'pave' });

  // ---- The headland behind (rows 0-3): bare rock, stepping up away from the quay.
  for (let y = 0; y <= 3; y++) for (let x = 0; x < W; x++) {
    if ((x >= 5 && x <= 22) || (x >= 26 && x <= 29)) continue; // the terrace and the lighthouse
    const z = 240 - y * 40;
    // The headland's rock: crags down to the quay (an east face where the rock ends), a rock top.
    const eastEnd = x === W - 1 || x === 4 || x === 25;
    S.cliff(x, y, z, { south: 0, east: eastEnd ? 0 : null });
    S.add(H2, ['rock_top', 'rock_top_1', 'rock_top_2'][(x * 7 + y * 3) % 3], x, y, z, 1, 1, 0);
    // Boulders, gorse and thyme on the rock, more along its edges, to break the headland's square corners.
    const edge = y === 3 || eastEnd || x === 0 || x === 23;
    const r = ((x * 37 + y * 61) % 17) / 17;
    if (r < (edge ? 0.35 : 0.15)) S.prop(H2, r < 0.12 ? 'rock_a' : r < 0.24 ? 'gorse_a' : 'thyme', x, y, z);
  }
  // The harbor-front terrace (x5-22), two storeys against the rock; doors at x6, x12 (the Harbor Office), x18.
  const front = Array.from({ length: 18 }, (_, i) => { const x = 5 + i; return x === 5 || x === 22 ? '#' : DOORS[x] ? 'D' : x % 3 === 0 ? 'w' : '#'; }).join('');
  S.house(5, 0, 18, 4, { front, upper: front.replace(/D/g, 'w'), plaster: 'sage', roof: 'flat' });
  // The lighthouse on its rock (26-29, 0-3), its door facing south onto (27-28, 3).
  S.prop(H2, 'lighthouse', 26, 0, 0, 4, 4);

  // ---- On the quay: the sign west to the Bilge, crates, nets, bollards.
  S.prop(H2, 'sign_bilge', 1, 4, 0, 3, 1);
  S.prop(H2, 'crates_pair', 7, 4, 0, 2, 1);
  S.prop(H2, 'nets', 20, 4, 0);
  S.prop(H2, 'bollard_rope', 8, 8, 0); S.prop(H2, 'bollard_rope', 18, 8, 0);
  S.prop(H2, 'bollard', 13, 8, 0);

  // ---- The quay edge (row 9) and the sea (rows 10-13); the culvert (1-2, 9) where the canal
  // runs out under the quay, and the Keyhole (30-31, 9) worn through the rock under the lighthouse.
  const faced = (x) => x === 1 || x === 2 || x === 30 || x === 31;
  for (let x = 0; x < W; x++) {
    S.column(x, 9, SEA, faced(x) ? [] : [['quay_s', 40]], [], ['pave_nw', 0]);
    S.prop('town', 'lip_x', x, 9, 0);
    for (let y = 10; y <= 19; y++) if (!(y === 10 && (x === 1 || x === 2))) S.add('town', y === 10 ? 'water_n' : 'water', x, y, SEA, 1, 1, 0);
  }
  S.add(H2, 'culvert', 1, 9, SEA, 2, 1, 0.1);
  S.add(H2, 'outflow', 1, 10, SEA, 2, 1, 0);
  S.add(H2, 'keyhole', 30, 9, SEA, 2, 1, 0.1);
  // Mott's ferry, the Persistence, alongside (bobbing).
  S.add(H2, 'persistence', 8, 10.1, SEA, 10, 3, 1); // half a tile off the quay, so the hull clears its edge
  // Foundations down the map's east edge to the ground in front, so nothing there hangs in mid-air.
  underpin(S, { W, H: 14, floor: -40 });
  return S;
}

const base = build();
// A click on the boat goes to the ferry hotspot it covers.
const list = base.done().map((d) => (d.s === H2 && d.f === 'persistence' ? { ...d, pick: 'ferry' } : d));
// follows: the Harbor doesn't change in Act 2 (Act 5's risen Harbor falls back to the converter).
// hide: the ferry's SNES sprite (the scene draws the Persistence itself).

// What lies around the map, beyond its edges (iso.backdrop: drawn behind the scene, takes no
// clicks, doesn't move the camera's bounds), with the sea and sky behind it all (iso.sky).
function backdrop() {
  const B = isoScene();
  // The headland behind (north) and past the lighthouse (east), climbing away from the quay;
  // the rock reaches the quay's east end (row 9), so the quay butts into it.
  rockBeyond(B, { x0: -10, x1: 39, y0: -8, y1: -1, zAt: (x, y) => 280 + 40 * Math.min(4, -y) });
  rockBeyond(B, { x0: 32, x1: 39, y0: 0, y1: 9, zAt: (x, y) => 240 - 20 * y });
  // The lighthouse's rock: the ground its tower stands on, round the doorstep.
  rockBeyond(B, { x0: 26, x1: 29, y0: 0, y1: 3, zAt: () => 0 });
  // West, toward the Bilge: the harbor front goes on, its houses against the rock and the quay
  // in front of them, to the quay's edge.
  townBlocks(B, { x0: -10, x1: -1, y0: -2, y1: 3, zTop: 192 });
  B.floor(-10, 4, 10, 5, { kind: 'pave' });
  for (let x = -10; x < 0; x++) { B.column(x, 9, -40, [['quay_s', 40]], [], ['pave_nw', 0]); B.prop('town', 'lip_x', x, 9, 0); }
  // The sea all round the front.
  seaBeyond(B, { x0: -10, x1: -1, y0: 10, y1: 25 });
  seaBeyond(B, { x0: 32, x1: 39, y0: 10, y1: 25 });
  seaBeyond(B, { x0: 0, x1: 31, y0: 20, y1: 25 });
  return B.done();
}
const around = splitAround(backdrop(), W, 14);
// The surroundings: the town east and south of the map in front of it (iso.front), the rest behind.
export const harborIso = { scene: () => list, floor: base.floorHeight(0), follows: [], hide: ['ferry_sprite'], sky: ISLAND_SKY, backdrop: () => around.back, front: () => around.front };
