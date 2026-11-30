// What lies past Act 2's maps' open edges in the isometric view, so the screen
// beyond the last column or row isn't black (the art task's approach in
// Cistern Court, court-iso.js), and the sides of stairs cut down through a
// street's edge.

/**
 * The town beyond an open east or west edge: on the east edge, retaining
 * faces from the street down to the roofs below (a west edge's faces point
 * away from the camera); then bands of lower houses' roofs, each 80 px lower
 * and two tiles further out, from the kit's lowRoofs (varied by position).
 *   townBeyond(S, { side: 'east' | 'west', x, y0, y1, z, bands = 3, faces = true })
 *   x: the map's edge column; y0..y1: the rows the edge looks out over; z: the street's
 *   height there; faces: false where the edge column already has its own faces (houses).
 */
export function townBeyond(S, { side, x, y0, y1, z = 0, bands = 3, faces = true }) {
  if (side === 'east' && faces) {
    for (let y = y0; y <= y1; y++) S.column(x, y, z - 120, [], [['retain_e', 40], ['retain_e', 40], ['retain_e', 40]], null);
  }
  for (let b = 0; b < bands; b++) {
    const bx = side === 'east' ? x + 1 + b * 2 : x - 2 - b * 2;
    for (let y = y0 - (y0 % 2); y <= y1; y += 2) S.lowRoofs(bx, y, 2, { z: z - 80 * (b + 1) });
  }
}

// The sky behind everything on Act 2's outdoor maps (iso.sky): daylight at the top of the
// screen down through the haze to the sea, since beyond Tessel's edges, in every
// direction, there's the sea. Act 2 is all daytime.
export const ISLAND_SKY = ['#8fbfe0', '#b9d7ea', '#9cc2d6', '#5f97b4', '#3b7392'];

/**
 * The town behind a north edge, rising (or falling, with a negative step) up the hill:
 * bands of lower houses' roofs, each two rows further north and `step` px higher.
 *   townAbove(S, { y, x0 = 0, w, z, step = 80, bands = 3 })   y: the map's top row
 */
export function townAbove(S, { y, x0 = 0, w, z, step = 80, bands = 3 }) {
  for (let b = 1; b <= bands; b++) S.lowRoofs(x0, y - 2 * b, w, { z: z + step * (b - 1) });
}

/**
 * Bare rock (the art task's crags and rock tops) over a rectangle of tiles, each at the
 * height zAt(x, y), faced down to its south and east neighbors.
 *   rockBeyond(S, { x0, x1, y0, y1, zAt, bottom })
 */
export function rockBeyond(S, { x0, x1, y0, y1, zAt, bottom = null }) {
  const tops = ['rock_top', 'rock_top_1', 'rock_top_2'];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const z = zAt(x, y);
      // The outer rows' faces go down to `bottom` (the ground in front: the sea, say), or 120 px.
      const s = y < y1 ? zAt(x, y + 1) : bottom ?? z - 120;
      const e = x < x1 ? zAt(x + 1, y) : bottom ?? z - 120;
      S.cliff(x, y, z, { south: s < z ? s : null, east: e < z ? e : null });
      S.add('act2_harbor', tops[(((x * 7 + y * 3) % 3) + 3) % 3], x, y, z, 1, 1, 0);
    }
  }
}

/**
 * Whole houses beyond an edge, standing from zBase up to about zTop, in 2 x 2 blocks with
 * varied plaster and roofs, for a hillside where the town beside the map stays near its
 * level (the Hundred Steps' landings) and lower roofs alone would sink out of view.
 *   blocksBeyond(S, { x0, x1, y0, y1, zBase, zTop })
 */
const PLASTERS = ['white', 'ochre', 'rose', 'sky', 'sage', 'white'];
export function blocksBeyond(S, { x0, x1, y0, y1, zBase, zTop }) {
  const storeys = Math.max(1, Math.ceil((zTop - zBase) / 96));
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      const k = ((x * 5 + y * 3) % 6 + 6) % 6;
      const front = k % 2 ? 'w#' : '#w';
      const n = storeys + (k === 3 ? 1 : 0);
      // Windows on every storey, front and side (the art review: no blank walls).
      const upper = Array.from({ length: n - 1 }, (_, i) => (i % 3 === 1 ? 'ww' : k % 2 ? 'w#' : '#w'));
      S.house(x, y, 2, 2, { z: zBase, storeys: n, front, upper, side: 'ww', plaster: PLASTERS[k], roof: k % 3 === 1 ? 'hip' : 'flat' });
    }
  }
}

/**
 * The town around a map: whole houses whose roofs stand at zTop and whose walls run 576 px
 * down, far below anything the camera sees, so no band of roofs floats over the sky (the art
 * review). Also used as a plinth under the lower houses inside a map's edge rows.
 *   townBlocks(S, { x0, x1, y0, y1, zTop })
 */
export function townBlocks(S, { x0, x1, y0, y1, zTop }) {
  blocksBeyond(S, { x0, x1, y0, y1, zBase: zTop - 576, zTop });
}

/**
 * A hillside of houses: rows of townBlocks two tiles deep, each row's roofs `rise` px above
 * the row in front of it (north of it, when rising), so the houses step up or down the slope
 * with their roofs and terraces showing between the rows (the art review), not one tall wall.
 *   townSlope(S, { x0, x1, yNear, yFar, zNear, rise = 96 })
 *   yNear: the row nearest the map (the first band starts there); yFar: the last row out
 *   (above or below yNear); zNear: the first band's roof height.
 */
export function townSlope(S, { x0, x1, yNear, yFar, zNear, rise = 96 }) {
  const dir = yFar < yNear ? -1 : 1;
  for (let k = 0; ; k++) {
    const a = yNear + dir * 2 * k;
    if (dir < 0 ? a < yFar : a > yFar) break;
    const y0 = dir < 0 ? a - 1 : a;
    townBlocks(S, { x0, x1, y0, y1: y0 + 1, zTop: zNear + rise * k });
  }
}

/**
 * Split a map's surroundings: the town beyond its east or south edge (x >= W or y >= H) stands in
 * front of the map, so it goes in iso.front, drawn after the scene, where it covers the map's edges
 * as depth says it should; the rest (north and west of the map, and the plinths inside its edge
 * rows) stays in iso.backdrop, drawn behind the scene.
 *   const { back, front } = splitAround(list, W, H)
 */
export function splitAround(list, W, H) {
  const back = [], front = [];
  for (const d of list) {
    const x = Math.floor(d.x - (d.fw || 1) / 2), y = Math.floor(d.y - (d.fd || 1) / 2);
    (x >= W || y >= H ? front : back).push(d);
  }
  return { back, front };
}

/**
 * Foundations under a map's east edge, so nothing there ends in mid-air (the client: the "floating
 * city" is the same class of glitch as the void; the engine's nothing-floats check). The town
 * beside a map is in the backdrop, drawn behind the scene, so it can't hold the edge up: each tile
 * of the edge column (x = W - 1) carries its own walls down from its lowest piece to the ground in
 * front, `floor` (or floorAt(y)). A house's wall goes on down as storeys of the same plaster, with
 * windows, the last part in ashlar courses; anything else (a street, a landing, a quay) gets a
 * retaining wall. Call it after the scene is built, before done().
 *   underpin(S, { W, H, floor, floorAt })
 */
export function underpin(S, { W, H, floor = 0, floorAt = null }) {
  const x = W - 1;
  const low = new Map(), plaster = new Map();
  for (const d of S.done()) {
    const x0 = Math.floor(d.x - (d.fw || 1) / 2), y0 = Math.floor(d.y - (d.fd || 1) / 2);
    if (x < x0 || x > x0 + (d.fw || 1) - 1) continue;
    for (let y = y0; y <= y0 + (d.fd || 1) - 1; y++) {
      if (y < 0 || y >= H) continue;
      if (!low.has(y) || d.z < low.get(y)) low.set(y, d.z);
      const m = /^[wu]_([a-z0-9]+)_[se]_/.exec(d.f);
      if (m && d.s === 'town') plaster.set(y, m[1]);
    }
  }
  for (const [y, z] of low) {
    const ground = floorAt ? floorAt(y) : floor;
    if (z <= ground) continue;
    const faces = [];
    let rest = z - ground;
    const pl = plaster.get(y);
    if (pl) {
      // A house: its walls carried down as storeys of the same plaster, a rusticated plinth at the foot.
      for (let k = 0; rest >= 136; k++, rest -= 96) faces.push([`u_${pl}_e_${k % 2 ? 'plain' : 'window'}`, 96]);
      if (rest >= 40) { faces.push(['rustic_e', 40]); rest -= 40; }
    } else {
      // A street or landing edge: a coping at the top, then a blind arcade down the height so a tall
      // wall reads built, not a dam (the art review), the rest in ashlar courses.
      if (rest >= 40) { faces.push(['retain_cap_e', 40]); rest -= 40; }
      for (; rest >= 120; rest -= 80) faces.push(['blind_arcade_e', 80]);
    }
    for (; rest > 0; rest -= 40) faces.push(['retain_e', 40]);
    // Stacked from the ground up: the courses at the foot first.
    faces.reverse();
    const total = faces.reduce((n, [, h]) => n + h, 0);
    S.column(x, y, z - total, [], faces, null);
  }
}

/**
 * Dress tall south-facing retaining walls (a terrace's town:retain_s courses) as built walls, not
 * blank ones (the art review): on each tile's stack the top course becomes a coping
 * (retain_cap_s), and below it each pair of courses becomes one blind-arch course
 * (blind_arcade_s, 80 px); a stack under three courses is left as it is. Works on a done() list.
 *   arcadeRetaining(list) -> list
 */
export function arcadeRetaining(list) {
  const stacks = new Map();
  for (const d of list) {
    if (d.s !== 'town' || d.f !== 'retain_s') continue;
    const k = `${d.x},${d.y}`;
    if (!stacks.has(k)) stacks.set(k, []);
    stacks.get(k).push(d);
  }
  const drop = new Set(), swap = new Map();
  for (const st of stacks.values()) {
    if (st.length < 3) continue;
    st.sort((a, b) => b.z - a.z); // top first
    swap.set(st[0], 'retain_cap_s');
    for (let i = 1; i + 1 < st.length; i += 2) {
      swap.set(st[i + 1], 'blind_arcade_s'); // the lower course of the pair carries the 80 px arch
      drop.add(st[i]);
    }
  }
  return list.filter((d) => !drop.has(d)).map((d) => (swap.has(d) ? { ...d, f: swap.get(d) } : d));
}

/** Open water over a rectangle of tiles at height z (the town kit's water, by position). */
export function seaBeyond(S, { x0, x1, y0, y1, z = -40 }) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) S.add('town', 'water', x, y, z, 1, 1, 0);
}

/**
 * The town below a south edge, past the kit's first band of lower roofs at row y
 * (z its eaves): more bands, each two rows further out and 80 px lower.
 *   townBelow(S, { y, x0 = 0, w, z = -80, bands = 2 })
 */
export function townBelow(S, { y, x0 = 0, w, z = -80, bands = 2 }) {
  for (let b = 1; b <= bands; b++) S.lowRoofs(x0, y + 2 * b, w, { z: z - 80 * b });
}

/**
 * The sides of a stair cut down through a street's edge: under each stair tile, wall
 * courses from `floor` up to the tile's base; an east face where the tile east of it
 * isn't stair; a south face on the stair's last row. And on the column just west of the
 * stair, the east face the stair leaves open (the black notch at a stair's head).
 *   stairWell(S, { xs: [x, ...], rows: [[y, zHigh], ...], floor = -120, westColumn = true })
 */
export function stairWell(S, { xs, rows, floor = -120, westColumn = true }) {
  const last = rows[rows.length - 1][0];
  const east = Math.max(...xs);
  for (const [y, zHigh] of rows) {
    const base = zHigh - 40;
    const n = Math.max(0, Math.round((base - floor) / 40));
    if (!n) continue;
    const courses = (f) => Array.from({ length: n }, () => [f, 40]);
    for (const x of xs) S.column(x, y, floor, y === last ? courses('retain_s') : [], x === east ? courses('retain_e') : [], null);
  }
  if (westColumn) {
    const wx = Math.min(...xs) - 1;
    for (const [y, zHigh] of rows) {
      const n = Math.max(0, Math.round((zHigh - floor) / 40));
      S.column(wx, y, floor, [], Array.from({ length: n }, () => ['retain_e', 40]), null);
    }
  }
}
