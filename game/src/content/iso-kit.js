// Scene helpers for the isometric view: assemble a map's drawables from the
// art kit (game/assets/iso, sheet `town` and friends) with calls that mirror
// the SNES layout helpers (act2/common.js: house, pave, lamp, pot, bench), so a
// map's iso scene reads like its compose(). The result is the `{ scene, floor }`
// pair a map carries as `map.iso` (engine README, "Isometric view").
//
//   const S = isoScene();
//   S.floor(0, 5, 32, 8, { kind: 'pave' });                    // walkable paving at z 0
//   S.house(0, 0, 3, 5, { front: '#D#', upper: '#w#', plaster: 'sky', roof: 'hip' });
//   S.stairs(3, 4, { dir: 'down', z: 40 });                    // descends toward the street
//   S.lamp(5, 9);
//   return S.done();                                           // the drawables
//
// Units: tiles for x and y, screen pixels for heights (a storey is 96, a step
// run 40). Drawables: { s, f, x, y, z, fw, fd, layer } with (x, y) the
// footprint's center; layer 0 floors, 0.1 wall faces, 0.2 tops, 1 props.
// See docs/iso-art-direction.md ("The town kit").

const T = 'town';
export const STOREY = 96;

const hash = (x, y, s = 0) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const q = (x, y) => `${y % 2 ? 's' : 'n'}${x % 2 ? 'e' : 'w'}`;

/** The floor frame for a kind at (x, y). Kinds: pave, pave_shade, cobble, yard, water. */
export function floorFrame(kind, x, y) {
  if (kind === 'pave') {
    const alt = (((x >> 1) * 7 + (y >> 1) * 13) % 3) === 0 ? 'pave2' : 'pave';
    return `${alt}_${q(x, y)}`;
  }
  if (kind === 'pave_shade') return 'pave_shade';
  if (kind === 'cobble') return `cobble_${Math.floor(hash(x, y, 1) * 4)}`;
  if (kind === 'yard') return `yard_${Math.floor(hash(x, y, 2) * 3)}`;
  if (kind === 'water') return 'water';
  return kind;
}

const FRONT = { '#': 'plain', w: 'window', b: 'window_box', c: 'window_closed', D: 'door', E: 'door_blue', S: 'shop', A: 'arch', p: 'pipe', l: 'blind', x: 'patch', n: 'niche' };
const UPPER = { '#': 'plain', w: 'window', b: 'window_box', c: 'window_closed', B: 'balcony', p: 'pipe', l: 'blind', x: 'patch', n: 'niche' };

// A long facade written as plain windows and wall gets some variety, chosen by position: some
// shutters closed, a window box, now and then a balcony upstairs; a drainpipe, a walled-up arch or a
// patch of fallen plaster on plain wall. (house()'s `vary: false` keeps a facade exactly as written.)
function vary(ch, x, y, storey, grand = true) {
  const h = hash(x, y, 41 + storey);
  // A plain house keeps its wall mostly empty: some shutters closed, a window box, a rare patch of fallen plaster.
  if (!grand) return ch === 'w' ? (h < 0.14 ? 'c' : h < 0.24 ? 'b' : 'w') : ch === '#' ? (h < 0.05 ? 'x' : '#') : ch;
  if (ch === 'w') return h < 0.18 ? 'c' : h < 0.32 ? 'b' : storey > 0 && h < 0.4 ? 'B' : 'w';
  if (ch === '#') return h < 0.06 ? 'p' : h < 0.14 ? 'l' : h < 0.21 ? 'x' : '#';
  return ch;
}
const SIDE = { '#': 'plain', w: 'window', b: 'window', c: 'window_closed', D: 'door', x: 'patch' };
const SIDE_UP = { '#': 'plain', w: 'window', b: 'window', c: 'window_closed', B: 'window' };
// Cornice frames are 10 px tall (town:cornice_<plaster>_<a|b|c>_<s|e>); dressings draw after a column's faces.
const CORNICE_PX = 10;
const L_QUOIN = 0.12, L_PIPE = 0.125, L_CORNICE = 0.13;

/**
 * Split a block w wide into houses ("units") 2–4 tiles wide, by position (never leaving one a
 * single tile wide); blocks up to 3 wide stay one house.
 */
function unitWidths(x0, y0, w) {
  if (w <= 3) return [w];
  const out = [];
  let left = w, i = 0;
  while (left > 0) {
    let u = left <= 4 ? left : 2 + Math.floor(hash(x0 + i, y0, 60) * 3);
    if (left - u === 1) u = u === 4 ? 3 : u + 1;
    if (left - u === 1) u = left;
    out.push(u); left -= u; i++;
  }
  return out;
}

export function isoScene() {
  const out = [];
  const heights = new Map(); // walkable tiles' z
  const floorTop = new Map(); // the highest floor laid on each tile, walkable or not
  const key = (x, y) => `${x},${y}`;
  const add = (s, f, x, y, z = 0, fw = 1, fd = 1, layer = 1) => { out.push({ s, f, x: x + fw / 2, y: y + fd / 2, z, fw, fd, layer }); };
  const pending = []; // houses, built in done()
  // A wall dressing over a face: dropped with the face it dresses (done()).
  const dress = (f, x, y, z, layer, dir, top) => { add(T, f, x, y, z, 1, 1, layer); out[out.length - 1].face = [dir, x, y, top]; };

  /**
   * Could part of a house (columns xs…xe of a block at x0, y0, d deep, standing at z) rise to `top`
   * without hiding anywhere people walk? It may not if any walkable tile lies behind it (north, or
   * west of the block's west end) within reach of the extra height on screen.
   */
  function mayRise(x0, xs, xe, y0, d, z, top) {
    // A tile is behind the unit on screen if it shares one of the unit's screen columns (x − y)
    // and lies nearer the back (smaller x + y), within the reach of the unit's height.
    const yf = y0 + d - 1, reach = 2 * Math.ceil((top - z) / 32) + 4;
    for (const [k, v] of heights) {
      const [x, y] = k.split(',').map(Number);
      if (v >= top) continue;
      const c = x - y, s = x + y;
      if (c < xs - yf - 1 || c > xe - y0 + 1) continue;
      if (s < xs + y0 - reach || s > xe + yf) continue;
      // Tiles in front of the unit's faces aren't hidden by it.
      if (y > yf || x > xe) continue;
      return false;
    }
    return true;
  }

  function buildHouse(x0, y0, w, d, { z = 0, front = '#'.repeat(w), upper = null, storeys = null, side = null, plaster = 'white', roof = 'flat', roofProps = true, vary: varied = true,
    massing = !front.includes('_'), grand = front.includes('_'), units = null, raise = null, second = null, roofs = null, dressing = true } = {}) {
    // (A front with '_' has a landmark set into it, a public building: one grand house by default.)
    const ups = upper == null ? [] : Array.isArray(upper) ? [...upper] : [upper];
    const n = storeys ?? 1 + ups.length;
    while (ups.length < n - 1) ups.push('#'.repeat(w));
    const sd = side ?? '#'.repeat(d);
    const yf = y0 + d - 1;
    // ---- The houses in the block, each with its own wash, height and roof.
    const widths = units ?? (massing ? unitWidths(x0, y0, w) : [w]);
    const flip = hash(x0, y0, 61) < 0.5;
    let xs = x0;
    const U = widths.map((uw, i) => {
      const u = { xs, xe: xs + uw - 1, w: uw, i };
      xs += uw;
      u.v2 = second != null ? (Array.isArray(second) ? !!second[i] : !!second) : massing ? (widths.length > 1 ? flip !== (i % 2 === 1) : hash(x0, y0, 64) < 0.4) : false;
      const r = hash(u.xs, y0, 62);
      u.rise = raise != null ? (Array.isArray(raise) ? raise[i] ?? 0 : raise) : !massing || roof !== 'flat' ? 0 : widths.length > 1 ? (r < 0.28 ? 40 : n >= 2 && r < 0.42 && w >= 6 ? STOREY : 0) : r < 0.2 ? 40 : 0;
      if (raise == null && u.rise && !mayRise(x0, u.xs, u.xe, y0, d, z, z + n * STOREY + u.rise)) u.rise = 0;
      u.H = n * STOREY + u.rise;
      u.pn = plaster + (grand ? 'g' : '') + (u.v2 ? '2' : '');
      return u;
    });
    // A hipped roof stands ~1 m over the walls and its eave overhangs: only where no walkable tile
    // lies beside the house or behind it on screen (it would catch clicks meant for an exit there).
    const hipOk = (u) => {
      if (!mayRise(x0, u.xs, u.xe, y0, d, z, z + u.H + 48)) return false;
      for (let y = y0 - 1; y <= yf; y++) for (const x of [u.xs - 1, u.xe + 1]) if (heights.has(key(x, y))) return false;
      for (let x = u.xs; x <= u.xe; x++) if (heights.has(key(x, y0 - 1))) return false;
      return true;
    };
    U.forEach((u, i) => {
      const prev = U[i - 1];
      const h = hash(u.xs, y0, 63);
      u.roof = roofs?.[i] ?? (roof !== 'flat' ? roof
        : massing && widths.length > 1 && h < 0.2 && u.rise === 0 && u.w <= 6 && d <= 6 && (!prev || prev.H <= u.H) && hipOk(u) ? 'hip' : 'flat');
      u.cornice = u.roof !== 'flat' || !dressing || !grand ? null : [null, 'a', 'b', 'c', 'a'][Math.floor(hash(u.xs, y0, 65) * 5)];
    });
    const unitAt = (x) => U.find((u) => x >= u.xs && x <= u.xe);
    // A unit's storeys as [kind, height] from its foot: 'w' ground, 'u' upper (i: which), 'c' an attic course.
    const segs = (u) => {
      const s = [['w', STOREY, 0]];
      for (let i = 1; i < n; i++) s.push(['u', STOREY, i]);
      if (u.rise === STOREY) s.push(['u', STOREY, n]);
      if (u.rise === 40) s.push(['c', 40, n]);
      return s;
    };
    const upAt = (i) => ups[Math.min(i, ups.length) - 1] ?? '#'.repeat(w);
    const vy = (c, x, y, i) => (varied ? vary(c ?? '#', x, y, i, grand) : c ?? '#');
    // A plain house's one or two features, chosen by position: a blue door, a balcony, a window
    // box, a vine, a lamp, a niche. ov: letters replacing the facade's at 'x,storey'; extra: dressings.
    const ov = new Map(), extra = [];
    if (!grand && dressing) U.forEach((u) => {
      const prev = U[u.i - 1];
      const at = (s) => Array.from({ length: u.w }, (_, k) => u.xs + k).filter((x) => !(s === 0 && x === u.xs && prev));
      const g = (x) => vy(front[x - x0], x, yf, 0);
      const byDoor = (x) => 'DS'.includes(front[x - x0 - 1] ?? '') || 'DS'.includes(front[x - x0 + 1] ?? '');
      const pick = (list, salt) => list[Math.floor(hash(u.xs, y0, salt) * list.length)];
      // Each feature claims its tiles (x,storey); one that finds its tile taken is skipped.
      const put = (keys, v) => { if (keys.some((k2) => ov.has(k2))) return false; keys.forEach((k2) => ov.set(k2, v)); return true; };
      const cands = [];
      const doors = at(0).filter((x) => front[x - x0] === 'D');
      if (doors.length && plaster !== 'white') cands.push(() => put([`${pick(doors, 80)},0`], 'E'));
      const balc = [];
      for (let i = 1; i < n; i++) for (const x of at(i)) if (vy(upAt(i)[x - x0], x, yf, i) === 'w') balc.push([x, i]);
      if (balc.length) cands.push(() => { const [x, i] = pick(balc, 81); return put([`${x},${i}`], 'B'); });
      const wins = at(0).filter((x) => g(x) === 'w');
      if (wins.length) cands.push(() => put([`${pick(wins, 82)},0`], 'b'));
      const bare = at(0).filter((x) => g(x) === '#');
      const nearDoor = bare.filter(byDoor);
      if (bare.length) {
        cands.push(() => {
          const x = pick(nearDoor.length ? nearDoor : bare, 83);
          if (!put(n > 1 ? [`${x},0`, `${x},1`] : [`${x},0`], null)) return false;
          extra.push(['vine_root', x, z, z + STOREY]);
          if (n > 1) extra.push(['vine_up', x, z + STOREY, z + 2 * STOREY]);
          return true;
        });
      }
      if (nearDoor.length) cands.push(() => { const x = pick(nearDoor, 84); if (!put([`${x},0`], null)) return false; extra.push(['wall_lamp', x, z, z + STOREY]); return true; });
      const niches = [];
      for (let i = 0; i < n; i++) for (const x of at(i)) if ((i ? vy(upAt(i)[x - x0], x, yf, i) : g(x)) === '#') niches.push([x, i]);
      if (niches.length) cands.push(() => { const [x, i] = pick(niches, 85); return put([`${x},${i}`], 'n'); });
      let want = Math.min(cands.length, 1 + (hash(u.xs, y0, 86) < 0.45 ? 1 : 0));
      const order = cands.map((c, k) => [hash(u.xs + k, y0, 87), c]).sort((a, b) => a[0] - b[0]);
      for (const [, c] of order) if (want > 0 && c()) want--;
    });
    for (let y = y0; y < y0 + d; y++) for (let x = x0; x < x0 + w; x++) {
      const u = unitAt(x);
      const south = [];
      if (y === yf) {
        const ch = (c, i) => ov.get(`${x},${i}`) ?? vy(c, x, y, i);
        for (const [k, , i] of segs(u)) {
          if (k === 'w') south.push([`w_${u.pn}_s_${FRONT[ch(front[x - x0], 0)] ?? 'plain'}`, STOREY]);
          else if (k === 'u') south.push([`u_${u.pn}_s_${UPPER[ch(upAt(i)[x - x0], i)] ?? 'plain'}`, STOREY]);
          else south.push([u.w >= 3 && x === u.xs + (u.w >> 1) && hash(u.xs, y0, 66) < 0.6 ? `c_${u.pn}_s_vent` : `c_${u.pn}_s`, 40]);
        }
      }
      // East faces: the block's east end all the way up; where a house stands taller than its
      // neighbor to the east, the part above the neighbor's roof.
      const east = [];
      let ez = z;
      if (x === u.xe) {
        const next = U[u.i + 1];
        const from = next ? next.H : 0;
        let acc = 0;
        for (const [k, hh] of segs(u)) {
          if (acc + hh > from) {
            if (!east.length) ez = z + acc;
            const ch = next ? (hash(x, y, 67) < 0.3 ? 'w' : '#') : sd[y - y0] ?? '#';
            if (k === 'w') east.push([`w_${u.pn}_e_${SIDE[ch] ?? 'plain'}`, STOREY]);
            else if (k === 'u') east.push([`u_${u.pn}_e_${SIDE_UP[ch] ?? 'plain'}`, STOREY]);
            else east.push([`c_${u.pn}_e`, 40]);
          }
          acc += hh;
        }
      }
      // Under a hipped roof there's no flat top: drawn by column, it would show through the roof.
      const top = u.roof === 'flat' ? [`roof_${plaster}`, z + u.H] : null;
      S.column(x, y, z, south, [], top);
      if (east.length) S.column(x, y, ez, [], east, null);
    }
    // ---- Dressings: cornices, quoins at corners, downpipes between houses, vines and lamps.
    if (dressing) {
      U.forEach((u) => {
        const next = U[u.i + 1], prev = U[u.i - 1];
        const ss = segs(u);
        const foot = (j) => z + ss.slice(0, j).reduce((a, s) => a + s[1], 0);
        const qk = (s) => (s[0] === 'w' ? 'g' : s[0] === 'u' ? 'u' : 'c');
        const tall = (other) => !other || other.H < u.H;
        const coined = grand && (u.v2 || hash(u.xs, y0, 68) < 0.5);
        const pipeOk = [u.xs - 1, u.xs].every((x) => {
          const ch = (c, i) => vy(c, x, yf, i);
          return grand && ch(front[x - x0], 0) === '#' && !ups.some((s, i) => 'B_'.includes(ch(s[x - x0], i + 1)));
        });
        if (u.cornice) {
          for (let x = u.xs; x <= u.xe; x++) dress(`cornice_${u.pn}_${u.cornice}_s`, x, yf, z + u.H - CORNICE_PX, L_CORNICE, 's', z + u.H);
          if (tall(next)) for (let y = y0; y < y0 + d; y++) dress(`cornice_${u.pn}_${u.cornice}_e`, u.xe, y, z + u.H - CORNICE_PX, L_CORNICE, 'e', z + u.H);
        }
        ss.forEach((s, j) => {
          const fz = foot(j), tz = fz + s[1];
          if (coined) {
            // The south-east corner where the house ends or stands above its neighbor; the south-west
            // where the block begins or this house stands above the one to its west; the north-east likewise.
            if (!next || tz > z + next.H) { dress(`quoin_se_${qk(s)}_s`, u.xe, yf, fz, L_QUOIN, 's', tz); dress(`quoin_se_${qk(s)}_e`, u.xe, yf, fz, L_QUOIN, 'e', tz); dress(`quoin_ne_${qk(s)}`, u.xe, y0, fz, L_QUOIN, 'e', tz); }
            if (!prev || tz > z + prev.H) dress(`quoin_sw_${qk(s)}`, u.xs, yf, fz, L_QUOIN, 's', tz);
          }
          // A downpipe on the line between this house and the one to its west (not beside a door,
          // a shopfront, an archway, a balcony or a landmark's front).
          if (prev && pipeOk) {
            const last = j === ss.length - 1;
            const f = s[1] === 40 ? `dpipe${last ? '_top' : ''}_40` : `dpipe${j === 0 ? '_foot' : ''}${last ? '_top' : ''}_96`;
            dress(f, u.xs, yf, fz, L_PIPE, 's', tz);
          }
        });
        // A vine or a lamp on plain wall beside a door now and then (a plain house's come with its features).
        for (let x = u.xs; grand && x <= u.xe; x++) {
          const c = vy(front[x - x0], x, yf, 0);
          if (c !== '#' || x === u.xs && prev) continue;
          const byDoor = ['D', 'S'].includes(front[x - x0 - 1]) || ['D', 'S'].includes(front[x - x0 + 1]);
          const h = hash(x, yf, 69);
          if (byDoor && h < 0.3) {
            dress('vine_root', x, yf, z, L_QUOIN, 's', z + STOREY);
            if (n > 1 && h < 0.2) dress('vine_up', x, yf, z + STOREY, L_QUOIN, 's', z + 2 * STOREY);
          } else if (byDoor && h < 0.5) dress('wall_lamp', x, yf, z, L_QUOIN, 's', z + STOREY);
        }
      });
      for (const [f, x, fz, tz] of extra) dress(f, x, yf, fz, L_QUOIN, 's', tz);
    }
    // ---- Roofs: a terracotta hipped roof over a house, or a flat roof with its parapets and things.
    if (roof === 'hip' && U.every((u) => u.roof === 'hip')) { S.hipRoof(x0, y0, w, d, z + n * STOREY); return; }
    U.forEach((u) => {
      const next = U[u.i + 1], prev = U[u.i - 1];
      if (u.roof === 'hip') { S.hipRoof(u.xs, y0, u.w, d, z + u.H); return; }
      if (u.roof !== 'flat') return;
      // Parapets where the roof has an edge: not against a taller neighbor, nor between two houses of a height.
      const edges = 'ns' + (!prev || prev.H < u.H ? 'w' : '') + (!next || next.H < u.H ? 'e' : '');
      const h = hash(u.xs, y0, 70);
      const rail = massing && roofProps && h < 0.22 && u.w >= 2;
      const kinds = !massing ? null : rail
        ? ['roof_pergola', 'pot_geranium', 'pot_bay', 'roof_washing', 'pot_geranium', 'roof_room']
        : ['roof_chimney_0', 'roof_basin', 'roof_tank', 'roof_stack', 'roof_hatch', 'pot_geranium', 'roof_room', 'roof_washing', 'roof_stack_low', 'roof_chimney_1', 'roof_basin'];
      S.roofDressing(u.xs, y0, u.w, d, z + u.H, { plaster, props: roofProps, edges, rail, kinds });
      // Now and then a small blue dome on a house (never more than one a block).
      if (massing && roofProps && u.w >= 3 && d >= 3 && hash(u.xs, y0, 71) < 0.12 && !U.some((o) => o.dome)) {
        u.dome = true;
        add(T, 'dome_1x1', u.xe - 1, y0 + 1, z + u.H);
      }
    });
  }

  const S = {
    add,
    /** A raw prop from any sheet. */
    prop(s, f, x, y, z = 0, fw = 1, fd = 1) { add(s, f, x, y, z, fw, fd, 1); },
    /** A walkable floor at z (or `walk: false` for a floor you can't stand on). */
    floor(x0, y0, w, h, { z = 0, kind = 'pave', walk = true, sheet = T } = {}) {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        add(sheet, floorFrame(kind, x, y), x, y, z, 1, 1, 0);
        floorTop.set(key(x, y), Math.max(z, floorTop.get(key(x, y)) ?? -Infinity));
        if (walk) heights.set(key(x, y), z); else heights.delete(key(x, y));
      }
    },
    /** One column: south faces then east faces stacked from z0, then a top at its height. */
    column(x, y, z0, south = [], east = [], top = null, sheet = T) {
      let z = z0;
      for (const [f, h] of south) { add(sheet, f, x, y, z, 1, 1, 0.1); out[out.length - 1].face = ['s', x, y, z + h]; z += h; }
      z = z0;
      for (const [f, h] of east) { add(sheet, f, x, y, z, 1, 1, 0.1); out[out.length - 1].face = ['e', x, y, z + h]; z += h; }
      if (top) add(sheet, top[0], x, y, top[1], 1, 1, 0.2);
    },
    /**
     * A house block w×d with its front on the south (row y0+d−1) and its side on the east
     * (column x0+w−1). front: one letter per column for the ground storey (# w b c D S A, p drainpipe, l blind arch);
     * upper: a string (or a list, one per storey) for the storeys above (# w b c B p l); side: one
     * letter per row, north to south, for the east face (# w c D), used on every storey.
     * plaster: white | ochre | rose | sky | sage. roof: 'flat' | 'hip' | 'none'. A flat roof gets a parapet
     * round its edge and a few things on it (roofProps: false for a bare one).
     *
     * A block reads as a row of houses ("units", 2–4 tiles wide, by position): alternate units take
     * the plaster's second house (`<plaster>2`: a shade off, stone dressings, square heads), some
     * stand an attic course (40) or a storey taller where that hides nowhere people walk, some
     * flat units take a hipped roof, a roof terrace with a railing, a pergola, washing, a roof room,
     * a stack or a small dome; each wears a cornice (moulded, corbelled or a Genoese tile eave),
     * quoins at its corners now and then, a downpipe on the line with its neighbor, and a vine or a
     * wall lamp beside a door. Footprint, doors and windows stay where they're written. Options:
     * massing (false: one plain house as before, still in the new dress; default false when the
     * front has a '_' landmark gap), units ([widths] summing to w), raise (px, or [px per unit]:
     * 0 | 40 | 96), second (bool or [bool per unit]), roofs (['flat' | 'hip' | 'none' per unit]),
     * dressing (false: no cornices, quoins, pipes, vines or lamps).
     */
    house(x0, y0, w, d, opts = {}) {
      // Built when the scene is done, so a house can see which tiles around it are walkable before
      // it raises any part of itself (see raise below); its tiles stop being walkable now.
      for (let y = y0; y < y0 + d; y++) for (let x = x0; x < x0 + w; x++) heights.delete(key(x, y));
      pending.push(() => buildHouse(x0, y0, w, d, opts));
    },
    /**
     * A flat roof's parapet round the block's edge, and a few things on the roof (chimneys, a
     * Moonshine basin, a water tank, a hatch, a pot), chosen and placed by the block's position.
     * edges: which edges get a parapet (default all four); rail: the south edge an iron railing on a
     * curb instead (a roof terrace); kinds: the things to choose from.
     */
    roofDressing(x0, y0, w, d, z, { plaster = 'white', props = true, edges = 'nsew', rail = false, kinds = null } = {}) {
      for (let x = x0; x < x0 + w; x++) {
        if (edges.includes('n')) add(T, `parapet_${plaster}_n`, x, y0, z, 1, 1, 1);
        if (edges.includes('s')) add(T, rail ? 'rail_s' : `parapet_${plaster}_s`, x, y0 + d - 1, z, 1, 1, 1);
      }
      for (let y = y0; y < y0 + d; y++) {
        if (edges.includes('w')) add(T, `parapet_${plaster}_w`, x0, y, z, 1, 1, 1);
        if (edges.includes('e')) add(T, `parapet_${plaster}_e`, x0 + w - 1, y, z, 1, 1, 1);
      }
      if (!props || w * d < 2) return;
      const list = kinds ?? ['roof_chimney_0', 'roof_basin', 'roof_tank', 'roof_chimney_1', 'roof_hatch', 'pot_geranium', 'roof_basin'];
      const n = Math.min(4, 1 + Math.floor((w * d) / 6));
      const used = new Set();
      for (let i = 0; i < n; i++) {
        // Prefer tiles off the parapet's line when the roof is big enough to have any.
        let k = list[Math.floor(hash(x0 + i, y0, 31) * list.length)];
        const two = k === 'roof_pergola' || k === 'roof_washing';
        const wide = two ? w - 1 : w;
        if (wide < 1) k = 'pot_geranium';
        const ix = wide > 2 ? 1 + Math.floor(hash(x0, y0, 11 + i) * (wide - 2)) : Math.floor(hash(x0, y0, 11 + i) * Math.max(1, wide));
        const iy = d > 2 ? 1 + Math.floor(hash(x0, y0, 23 + i) * (d - 2)) : Math.floor(hash(x0, y0, 23 + i) * d);
        const cells = (two && wide >= 1) ? [`${ix},${iy}`, `${ix + 1},${iy}`] : [`${ix},${iy}`];
        if (cells.some((c) => used.has(c))) continue;
        cells.forEach((c) => used.add(c));
        if (cells.length === 2) add(T, k, x0 + ix, y0 + iy, z, 2, 1); else add(T, two ? 'pot_geranium' : k, x0 + ix, y0 + iy, z);
      }
    },
    /** Terracotta hipped roofs over a block, in pieces of at most 6×6. */
    hipRoof(x0, y0, w, d, z) {
      for (let y = y0; y < y0 + d; y += 6) for (let x = x0; x < x0 + w; x += 6) {
        const pw = Math.min(6, x0 + w - x), pd = Math.min(6, y0 + d - y);
        add(T, `hip_${pw}x${pd}`, x, y, z, pw, pd, 1);
      }
    },
    /** A raised floor at z over a block, with its exposed south and east faces down to `base`. */
    terrace(x0, y0, w, d, { z, base = 0, kind = 'pave', face = 'retain', walk = true } = {}) {
      const courses = Math.max(0, Math.ceil((z - base) / 40));
      const start = z - courses * 40;
      for (let y = y0; y < y0 + d; y++) for (let x = x0; x < x0 + w; x++) {
        const south = y === y0 + d - 1 ? Array.from({ length: courses }, () => [`${face}_s`, 40]) : [];
        const east = x === x0 + w - 1 ? Array.from({ length: courses }, () => [`${face}_e`, 40]) : [];
        S.column(x, y, start, south, east, null);
      }
      S.floor(x0, y0, w, d, { z, kind, walk });
    },
    /** One tile of stairs descending in `dir` (down = toward +y, right = +x…), from z at its high edge. */
    stairs(x, y, { dir = 'down', z = 40, walk = true } = {}) {
      add(T, `stairs_${dir}`, x, y, z - 40, 1, 1, 0.3);
      if (walk) heights.set(key(x, y), z - 20);
    },
    lamp(x, y, z = 0, { lit = false } = {}) { add(T, lit ? 'lamp_lit' : 'lamp', x, y, z); },
    bench(x, y, z = 0) { add(T, 'bench', x, y, z, 2, 1); },
    /** A pot: pot(x, y, kind?, z?) — kind 'pot_geranium' (default) or 'pot_bay'. */
    pot(x, y, kind = 'pot_geranium', z = 0) { if (typeof kind === 'number') [kind, z] = [typeof z === 'string' ? z : 'pot_geranium', kind]; add(T, kind, x, y, z); },
    /**
     * The roofs of the houses below a street's edge (cistern's lowhouse props), from x0 for w tiles,
     * their eaves at z. down: how far (px) their walls run on below the props' own (60 px), in plain
     * plaster courses (town:low_<plaster>), so a band doesn't float over the sky. Off by default: the
     * walls draw after the floors, so use it only where nothing walkable lies in front of the band.
     */
    lowRoofs(x0, y0, w, { z = -80, skip = [], down = 0 } = {}) {
      const LOW = { lowhouse_terra_2x2: 'ochre', lowhouse_flat_3x2: 'rose', lowhouse_flat_1x2: 'ochre', lowhouse_gable_2x2: 'ochre', lowhouse_flat_2x2_dome: 'rose', lowhouse_flat_3x2_stack: 'ochre' };
      const courses = Math.max(0, Math.ceil(down / 40));
      const walls = (k, x, kw, last) => {
        if (!courses) return;
        const c = LOW[k] ?? 'white', base = z - 60 - courses * 40;
        const run = (f) => Array.from({ length: courses }, () => [f, 40]);
        // A small window now and then in the course under the house (its own storey below the street).
        const front = (xx) => Array.from({ length: courses }, (_, j) => [j === courses - 2 && hash(xx, y0, 52) < 0.45 ? `low_${c}_s_win` : `low_${c}_s`, 40]);
        for (let i = 0; i < kw; i++) S.column(x + i, y0 + 1, base, front(x + i), i === kw - 1 && last ? run(`low_${c}_e`) : [], null);
        if (last) S.column(x + kw - 1, y0, base, [], run(`low_${c}_e`), null);
      };
      // Picked by position (not in a fixed cycle), so neighboring maps' bands don't repeat each other.
      const all = ['lowhouse_terra_3x2', 'lowhouse_flat_2x2', 'lowhouse_gable_3x2', 'lowhouse_flat_2x2_washing', 'lowhouse_flat_3x2', 'lowhouse_terra_2x2',
        'lowhouse_flat_2x2_dome', 'lowhouse_gable_2x2', 'lowhouse_flat_3x2_stack', 'lowhouse_flat_2x2'];
      const kinds = { length: all.length, pick: (x) => all[Math.floor(hash(x, y0, 51) * all.length)] };
      const narrower = { 3: ['lowhouse_flat_3x2', 'lowhouse_gable_3x2', 'lowhouse_terra_3x2'], 2: ['lowhouse_flat_2x2', 'lowhouse_gable_2x2', 'lowhouse_terra_2x2', 'lowhouse_flat_2x2_washing'], 1: ['lowhouse_flat_1x2', 'lowhouse_terra_1x2'] };
      let x = x0, i = 0;
      while (x < x0 + w) {
        if (skip.includes(x)) { x++; continue; }
        const k0 = kinds.pick(x + i++);
        let kw = k0.includes('3x2') ? 3 : 2;
        // Narrow the house until it fits before the next gap or the map's edge (down to one tile).
        while (kw > 1 && (skip.some((s) => s >= x && s < x + kw) || x + kw > x0 + w)) kw--;
        const k = kw === (k0.includes('3x2') ? 3 : 2) ? k0 : narrower[kw][i % narrower[kw].length];
        add('cistern', k, x, y0, z - 60, kw, 2, 1);
        // East faces only where the band breaks (past them, the next house hides them).
        walls(k, x, kw, x + kw >= x0 + w || skip.includes(x + kw));
        x += kw;
      }
    },
    /**
     * The SNES house() call, replayed: house(L, x0, y0, { top, mid, base, roofRows, palette })
     * from act2/common.js becomes a block w = top.length wide and roofRows + (mid ? 1 : 0) + 2
     * deep, its ground storey from `top`, an upper storey from `mid`, its plaster from `palette`.
     * `iso` adds what the SNES call can't say: { z, roof, side }.
     */
    snesHouse(x0, y0, { top, mid = null, roofRows = 1, palette = null } = {}, iso = {}) {
      const plaster = { white_sage: 'sage', sky: 'sky', ochre: 'ochre', rose: 'rose' }[palette] || 'white';
      const d = roofRows + (mid ? 1 : 0) + 2;
      S.house(x0, y0, top.length, d, { front: top, upper: mid ? [mid] : [], plaster, roof: 'flat', ...iso });
    },
    /**
     * Replay a list of recorded layout calls ({ fn, args } with fn one of house, lamp, pot, bench),
     * as layout() could record them, with per-call iso extras from `extra(call, i)`.
     */
    replay(calls, extra = () => ({})) {
      calls.forEach((c, i) => {
        const e = extra(c, i) || {};
        // house args as layout() records them, [x0, y0, opts], or as house() takes them, [L, x0, y0, opts].
        if (c.fn === 'house') { const [x0, y0, o] = typeof c.args[0] === 'number' ? c.args : c.args.slice(1); S.snesHouse(x0, y0, o, e); }
        else if (c.fn === 'lamp') S.lamp(c.args[0], c.args[1], e.z ?? 0, e);
        else if (c.fn === 'pot') S.pot(c.args[0], c.args[1], c.args[2] ?? 'pot_geranium', e.z ?? 0);
        else if (c.fn === 'bench') S.bench(c.args[0], c.args[1], e.z ?? 0);
      });
    },
    /**
     * A room, cut away as the era drew rooms (sheet `rooms`). The floor covers x0…x0+w−1 by
     * y0…y0+h−1; the north wall stands on row y0−1 and the west wall on column x0−1, both at full
     * height showing their inner faces; the south wall (row y0+h) and the east wall (column x0+w)
     * are 16 px stubs. set: shop | archive | crypt | lamp. doors and windows: [[x, y]] on any of
     * those wall tiles (windows only on the north and west walls; a door in a stub is a threshold,
     * walkable). floor: a frame name to use for every floor tile instead of the set's.
     */
    room(x0, y0, w, h, { set = 'shop', z = 0, doors = [], windows = [], floor = null } = {}) {
      const R = 'rooms';
      const has = (list, x, y) => list.some(([a, b]) => a === x && b === y);
      const kind = (x, y) => (has(doors, x, y) ? 'door' : has(windows, x, y) ? 'window' : 'plain');
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        add(R, floor ?? `${set}_floor_${hash(x, y, 5) < 0.3 ? 1 : 0}`, x, y, z, 1, 1, 0);
        heights.set(key(x, y), z);
      }
      // The back walls and their cut tops.
      add(R, `${set}_corner`, x0 - 1, y0 - 1, z, 1, 1, 0.1);
      add('flat', 'wall_cap_corner', x0 - 1, y0 - 1, z, 1, 1, 0.2);
      for (let x = x0; x < x0 + w; x++) {
        add(R, `${set}_s_${kind(x, y0 - 1)}`, x, y0 - 1, z, 1, 1, 0.1);
        add('flat', 'wall_cap_s', x, y0 - 1, z, 1, 1, 0.2);
        heights.delete(key(x, y0 - 1));
      }
      for (let y = y0; y < y0 + h; y++) {
        add(R, `${set}_e_${kind(x0 - 1, y)}`, x0 - 1, y, z, 1, 1, 0.1);
        add('flat', 'wall_cap_e', x0 - 1, y, z, 1, 1, 0.2);
        heights.delete(key(x0 - 1, y));
      }
      // The near walls, cut to stubs; a door is a threshold on a floor tile.
      const stub = (x, y, dir) => {
        const door = has(doors, x, y);
        if (door) { add(R, `${set}_floor_0`, x, y, z, 1, 1, 0); heights.set(key(x, y), z); } else heights.delete(key(x, y));
        add(R, `${set}_cut_${door ? 'door_' : ''}${dir}`, x, y, z);
      };
      for (let x = x0; x < x0 + w; x++) stub(x, y0 + h, 'x');
      for (let y = y0 - 1; y < y0 + h; y++) stub(x0 + w, y, 'y');
      add(R, `${set}_cut_corner`, x0 + w, y0 + h, z);
      heights.delete(key(x0 + w, y0 + h));
    },
    /**
     * What a block stands on: its visible faces (the south face of row y0+d−1, the east face of column
     * x0+w−1) carried down from `top` (px) to the ground in front of each tile, so nothing floats.
     * ground: a number, or (x, y) => z of the ground in front (the tile south of a south face, east of
     * an east face); where the ground is at or above `top` there's no face. style: 'ashlar' (dressed
     * retaining stone), 'rubble' (rough stone), 'plaster' (the house's plaster carried down, with the
     * odd small window; give `plaster`), 'arch' (an arcade of round arches 80 px tall where the drop
     * allows, ashlar above and below), or 'rock' (the island's crags, sheet act2_harbor). footing: a
     * stepped course at the foot (not for rock); plinth: 'rustic' for a house's rusticated plinth there
     * instead. style 'blind': a blind arcade (closed arches) where two courses fit, for tall walls.
     * cap: the top course with a coping like the street parapets (for a retaining wall under a street).
     * Faces are tagged, so done() drops any a floor hides.
     */
    foundation(x0, y0, w, d, { top, ground = 0, style = 'ashlar', plaster = 'white', footing = true, cap = false, plinth = null } = {}) {
      const g = typeof ground === 'function' ? ground : () => ground;
      const course = { ashlar: 'retain', rubble: 'rubble', plaster: `base_${plaster}`, arch: 'retain', blind: 'retain' }[style] ?? 'retain';
      const faces = (x, y, dir, z0) => {
        const n = Math.max(0, Math.ceil((top - z0) / 40));
        if (!n) return null;
        if (style === 'rock') { S.cliff(x, y, top, dir === 's' ? { south: z0, lip: false } : { east: z0, lip: false }); return null; }
        const base = top - n * 40;
        const list = [];
        for (let k = 0; k < n; k++) {
          if (k === 0 && n > 1 && (footing || plinth)) { list.push([plinth === 'rustic' ? `rustic_${dir}` : `footing_${dir}`, 40]); continue; }
          if (k === n - 1 && cap) { list.push([`retain_cap_${dir}`, 40]); continue; }
          // An arcade (open, or blind) where two courses fit above the footing, one arch per tile.
          if ((style === 'arch' || style === 'blind') && k === (footing || plinth ? 1 : 0) && n - k >= 2 + (cap ? 1 : 0)) {
            list.push([style === 'arch' ? `arcade_${dir}` : `blind_arcade_${dir}`, 80]); k++; continue;
          }
          const win = style === 'plaster' && dir === 's' && k === n - 2 && hash(x, y, 61) < 0.3;
          list.push([win ? `${course}_s_win` : `${course}_${dir}`, 40]);
        }
        return { base, list };
      };
      for (let x = x0; x < x0 + w; x++) {
        const y = y0 + d - 1, f = faces(x, y, 's', g(x, y + 1), x - x0);
        if (f) S.column(x, y, f.base, f.list, [], null);
      }
      for (let y = y0; y < y0 + d; y++) {
        const x = x0 + w - 1, f = faces(x, y, 'e', g(x + 1, y), y - y0);
        if (f) S.column(x, y, f.base, [], f.list, null);
      }
    },
    /** A freestanding pier from `bottom` up to `top` (px), capped: under a viaduct or an open raised walk. */
    pier(x, y, { top, bottom = 0 } = {}) {
      const n = Math.max(1, Math.ceil((top - bottom) / 40));
      for (let k = 0; k < n; k++) add(T, k === n - 1 ? 'pier_cap' : 'pier', x, y, top - (n - k) * 40, 1, 1, 1);
    },
    /**
     * A rock cliff under a tile at height z (sheet act2_harbor): faces down to the south neighbor's
     * height `south` and the east neighbor's height `east` (null for none), in 40 px courses picked
     * from one 3-tile-by-2-course crag pattern by position, the corner piece where a course has both
     * faces, and an uneven lip on top. The tile's own floor is the caller's.
     */
    cliff(x, y, z, { south = null, east = null, lip = true } = {}) {
      const H2 = 'act2_harbor';
      const i = (((x + y) % 3) + 3) % 3;
      const n = (to) => (to == null ? 0 : Math.max(0, Math.ceil((z - to) / 40)));
      const ns = n(south), ne = n(east);
      for (let k = 1; k <= Math.max(ns, ne); k++) {
        const base = z - k * 40, j = ((Math.round(base / 40) % 2) + 2) % 2;
        if (k <= ns && k <= ne) add(H2, `cliff_corner_se_p${i}_c${j}`, x, y, base, 1, 1, 0.1);
        else add(H2, `cliff_${k <= ns ? 's' : 'e'}_p${i}_c${j}`, x, y, base, 1, 1, 0.1);
      }
      if (lip && (ns || ne)) add(H2, `cliff_lip_${ns && ne ? 'se' : ns ? 's' : 'e'}_p${i}`, x, y, z, 1, 1, 0.05);
    },
    /** Where characters stand: z for each walkable tile recorded, else `fallback`. */
    floorHeight(fallback = 0) { const m = new Map(heights); return (x, y) => m.get(key(x, y)) ?? fallback; },
    /**
     * The drawables. A wall face is dropped when the tile in front of it has a floor at or above
     * the face's top: the floor's ground hides it, but the engine draws every face after every
     * floor, so it would show through (the seam between two terraces at one height, say).
     */
    done() {
      while (pending.length) pending.shift()();
      return out.filter((d) => {
        if (!d.face) return true;
        const [dir, x, y, top] = d.face;
        const front = floorTop.get(dir === 's' ? key(x, y + 1) : key(x + 1, y));
        return !(front >= top);
      }).map(({ face, ...d }) => {
        // Water tiles take their place in the water's 4×4 block, so its glint patches run across tiles.
        if (d.s === T && /^water(_[nw])?$/.test(d.f)) {
          const x = Math.floor(d.x - d.fw / 2), y = Math.floor(d.y - d.fd / 2);
          return { ...d, f: `${d.f}_p${(((x % 4) + 4) % 4) + (((y % 4) + 4) % 4) * 4}` };
        }
        return d;
      });
    },
  };
  return S;
}
