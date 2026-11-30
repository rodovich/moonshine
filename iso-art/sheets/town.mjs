// The town kit: modular pieces for Tessel's streets (Act 2 onward). Content
// assembles them with the scene helpers in game/src/content/iso-kit.js.
//
// Frame names:
//   Floors (64×32 diamonds, h 0): pave_<q>, pave2_<q> (q = nw|ne|sw|se, a 2×2 macro), pave_shade,
//     pave_crack, pave_moon_eye, pave_moon_eye_lit, scrape_x/_y/_turn (decals: the piano's gouges, over paving), cobble_0..3, yard_0..2, water_0..2 (anim water),
//     water_n_*, water_w_* (anims water_n, water_w: water with a quay wall to its north or west)
//     water[_n|_w]_p<0..15> (anims): position variants of a 4×4 block; iso-kit's done() swaps them in for water, water_n, water_w
//   Ground storeys (96 px, with a plinth): w_<pv>_s_<kind> on a south face, w_<pv>_e_<kind> on an east face
//     s kinds: plain window window_box window_closed door door_blue shop arch pipe (a drainpipe) blind (a walled-up arch)
//     niche patch (fallen plaster); e kinds: plain window window_closed door patch
//   Upper storeys (96 px): u_<pv>_s_<kind> (plain window window_box window_closed balcony pipe blind niche patch), u_<pv>_e_<kind> (plain window window_closed)
//   Attic courses (40 px): c_<pv>_s, c_<pv>_e, c_<pv>_s_vent; retain_s/e (ashlar), quay_s/e (wet stone at a canal);
//     low_<white|ochre|rose>_<s|e> (plain plaster under the lower houses' roofs)
//   plaster = white | ochre | rose | sky | sage (the SNES swaps; each wears its own shutters); pv = <plaster> (plain),
//     <plaster>2 (plain, a shade off, square heads), <plaster>g (grand: string courses, moulded surrounds, keystones),
//     <plaster>g2 (grand, stone dressings, square heads)
//   Dressings over faces (iso-kit's house()): cornice_<plaster>g[2]_<a|b|c>_<s|e>, quoin_se_<g|u|c>_<s|e>, quoin_sw_<k>,
//     quoin_ne_<k>, dpipe_[foot_][top_]96, dpipe[_top]_40, vine_root, vine_up, wall_lamp[_lit]
//   Roof things: roof_room[_green], roof_pergola, roof_washing (2×1), roof_stack[_low], rail_<n|s|e|w>
//   Roofs: roof_<plaster> (a flat roof's top, 64×32), lip_x, lip_y (its edge), hip_<w>x<d> (terracotta, w and d 1–6; base at the walls' top)
//   Domes: dome_1x1, dome_2x2
//   Stairs (40 px drop across a tile): stairs_down, stairs_up, stairs_right, stairs_left (named by the way they descend)
//   Parapets on flat roofs: parapet_<plaster>_<n|s|e|w> (a low wall with coping on that edge of the tile; house() adds them)
//   Roof props: roof_chimney_0/1, roof_basin, roof_tank, roof_hatch (house() scatters them on flat roofs)
//   Flight walls: flight_side (1×1, beside a stairs tile: origin 40 px below the flight's low edge, top sloping with the flight,
//     a parapet on it), flight_side_foot (the flight's last tile, origin at its low edge), flight_newel (a post at a wall's end)
//   Retaining dress: retain_cap_<s|e> (top course, coping like the street parapets), retain_pier_<s|e> (a run's end),
//     rustic_<s|e> (a house's rusticated plinth), blind_arcade_<s|e> (80 px)
//   Supports (40 px courses, stacked by S.foundation): rubble_<s|e>, base_<plaster>_<s|e> (+ base_<plaster>_s_win),
//     footing_<s|e> (the foot of a wall, stepped out), arcade_<s|e> (80 px, an arch), pier / pier_cap (freestanding)
//   Props: lamp, lamp_lit, bench (2×1), pot_geranium, pot_bay, crate, barrel, awning_<coral|blue|green>,
//     sign_<blue|green|coral>, railing_x, railing_y, laundry_3, laundry_4, bridge_y (2×4), mooring_post
import { frame, split, POST } from '../lib/jobs.mjs';
import { move, place, union } from '../lib/sdf.mjs';
import { cobbles } from '../models/ground.mjs';
import { facade, retainingWall, stairFlight, U } from '../models/arch.mjs';
import * as T from '../models/town.mjs';
import { bench, pot } from '../models/props.mjs';

const PI = Math.PI;
const STOREY = U(96);
const left = (p, sx) => sx < 0;
const right = (p, sx) => sx >= 0;
const floor = (name, build) => frame(name, build, { diamond: [1], fp: [1, 1], h: 0 });
const prop = (name, build, fp = [1, 1], h = 40, opts = {}) => frame(name, build, { post: POST.prop, shadow: true, fp, h, ...opts });
const arch = (name, build, fp = [1, 1], h = 40) => frame(name, build, { post: POST.arch, shadow: false, fp, h });

const S_KINDS = ['window', 'window_box', 'window_closed', 'door', 'door_blue', 'shop', 'arch', 'pipe', 'blind', 'niche'];
const E_KINDS = ['window', 'window_closed', 'door'];
const U_S = ['window', 'window_box', 'window_closed', 'balcony', 'pipe', 'blind', 'niche'];
const U_E = ['window', 'window_closed'];

function feature(kind, P, h) {
  if (kind === 'shop') return T.shopFeature({ color: P.shutters });
  if (kind === 'arch') return T.archFeature();
  if (kind === 'balcony') return T.balconyFeature();
  if (kind === 'pipe') return T.pipeFeature({ h });
  if (kind === 'blind') return T.blindFeature();
  return null;
}
const piece = (name, face, h, kind, P, plinth) => split(name, () => facade(face, h, ['shop', 'arch', 'balcony', 'pipe', 'blind'].includes(kind) ? 'custom' : kind, {
  color: P.shutters, wall: P.wall, plinth, feature: feature(kind, P, h), ...(plinth ? {} : { z0: 0.7, z1: 1.85 }),
}), { [name]: face === 's' ? left : right }, { trimTop: true, fp: [1, 1], h: Math.round(h * 40) });

export default {
  name: 'town',
  frames: () => {
    const out = [];
    // ---- Floors
    for (const q of ['nw', 'ne', 'sw', 'se']) {
      out.push(floor(`pave_${q}`, () => T.flagstones({ q })));
      out.push(floor(`pave2_${q}`, () => T.flagstones({ q, variant: 'b' })));
    }
    out.push(floor('pave_shade', () => T.flagstones({ q: 'nw', variant: 'shade' })));
    out.push(floor('pave_crack', () => T.flagstones({ q: 'se', variant: 'crack' })));
    // The piano's scrape on Lamp Street: decals over the paving (layer 0, after the floor).
    for (const k of ['x', 'y', 'turn']) out.push(floor(`scrape_${k}`, () => T.scrape(k)));
    // The moon-eyes set in the Crown's paving (CROWN_MOON_EYES); lit from Act 3 at dusk.
    out.push(floor('pave_moon_eye', () => T.moonEyeStone()), floor('pave_moon_eye_lit', () => T.moonEyeStone({ lit: true })));
    for (let s = 0; s < 4; s++) out.push(floor(`cobble_${s}`, () => cobbles({ seed: s })));
    for (let s = 0; s < 3; s++) out.push(floor(`yard_${s}`, () => T.yard({ seed: s })));
    for (let i = 0; i < 3; i++) out.push(floor(`water_${i}`, () => T.water({ t: i / 3 })));
    // The same in a 4×4 block of position variants, so glint patches run across tiles (iso-kit's done() picks them).
    for (const e of ['', '_n', '_w']) for (let p = 0; p < 16; p++) for (let i = 0; i < 3; i++) out.push(floor(`water${e}_p${p}_${i}`, () => T.water({ t: i / 3, edge: e ? e[1] : null, px: p % 4, py: p >> 2 })));
    // Water along a quay wall to its north or west: darker in the wall's shadow, the stone reflected.
    for (const e of ['n', 'w']) for (let i = 0; i < 3; i++) out.push(floor(`water_${e}_${i}`, () => T.water({ t: i / 3, edge: e })));

    // ---- Walls in each plaster: plain (`<plaster>`, and `<plaster>2` a shade off with square heads), and
    // grand (`<plaster>g`: string courses, moulded surrounds, keystones; `<plaster>g2`: stone dressings)
    for (const [name, P] of Object.entries(T.PLASTERS)) {
      for (const v of ['', '2', 'g', 'g2']) {
        const pn = name + v, o = { plaster: name, v2: v.endsWith('2'), grand: v.startsWith('g') };
        const seed = Object.keys(T.PLASTERS).indexOf(name) * 2 + (v.endsWith('2') ? 1 : 0) + 3;
        const wall = (fn, face, h, k, upper) => split(fn, () => T.townFacade(face, h, k, { ...o, upper, seed }), { [fn]: face === 's' ? left : right }, { trimTop: true, fp: [1, 1], h: Math.round(h * 40) });
        out.push(split(`w_${pn}_plain`, () => T.townFacade('s', STOREY, 'plain', o), { [`w_${pn}_s_plain`]: left, [`w_${pn}_e_plain`]: right }, { trimTop: true, fp: [1, 1], h: 96 }));
        for (const k of [...S_KINDS, 'patch']) out.push(wall(`w_${pn}_s_${k}`, 's', STOREY, k, false));
        for (const k of [...E_KINDS, 'patch']) out.push(wall(`w_${pn}_e_${k}`, 'e', STOREY, k, false));
        out.push(split(`u_${pn}_plain`, () => T.townFacade('s', STOREY, 'plain', { ...o, upper: true }), { [`u_${pn}_s_plain`]: left, [`u_${pn}_e_plain`]: right }, { trimTop: true, fp: [1, 1], h: 96 }));
        for (const k of [...U_S, 'patch']) out.push(wall(`u_${pn}_s_${k}`, 's', STOREY, k, true));
        for (const k of U_E) out.push(wall(`u_${pn}_e_${k}`, 'e', STOREY, k, true));
        // An attic course (40 px) to raise a house's parapet a step: plain, and with a small square vent.
        out.push(split(`c_${pn}`, () => T.townFacade('s', 1, 'plain', { ...o, upper: true }), { [`c_${pn}_s`]: left, [`c_${pn}_e`]: right }, { trimTop: true, fp: [1, 1], h: 40 }));
        out.push(wall(`c_${pn}_s_vent`, 's', 1, 'vent', true));
      }
      // Cornices crowning each house's wall (drawn over its top storey's faces), in its dressings' color.
      for (const v of ['g', 'g2']) for (const st of ['a', 'b', 'c']) {
        const trim = v === 'g2' ? T.PLASTERS2[name].trim : T.TRIM1[name];
        out.push(split(`cornice_${name}${v}_${st}`, () => union(T.cornice(st, 's', { trim }), T.cornice(st, 'e', { trim })), { [`cornice_${name}${v}_${st}_s`]: left, [`cornice_${name}${v}_${st}_e`]: right }, { fp: [1, 1], h: Math.round(T.CORNICE_H[st] * 40) }));
      }
      out.push(floor(`roof_${name}`, () => T.roofTopFor(P.wall)));
      for (const e of ['n', 's', 'e', 'w']) out.push(arch(`parapet_${name}_${e}`, () => T.roofParapet(e, P.wall), [1, 1], 16));
    }
    // ---- Wall dressings over the faces (iso-kit's house() places them): quoins at a house's corners
    // (g: a ground storey above its plinth, u: an upper storey, c: an attic course), a downpipe on the
    // line between two houses, a vine, a wall lamp.
    const B = T.BAND.h;
    for (const [k, z0, z1, h] of [['g', 0.2, 2.4 - B, 96], ['u', 0, 2.4 - B, 96], ['c', 0, 1 - B, 40]]) {
      out.push(split(`quoin_se_${k}`, () => T.quoins('se', { z0, z1 }), { [`quoin_se_${k}_s`]: left, [`quoin_se_${k}_e`]: right }, { fp: [1, 1], h }));
      out.push(split(`quoin_sw_${k}`, () => T.quoins('sw', { z0, z1 }), { [`quoin_sw_${k}`]: left }, { fp: [1, 1], h }));
      out.push(split(`quoin_ne_${k}`, () => T.quoins('ne', { z0, z1 }), { [`quoin_ne_${k}`]: right }, { fp: [1, 1], h }));
    }
    for (const [n, o, h] of [['dpipe_96', {}, 96], ['dpipe_top_96', { top: true }, 96], ['dpipe_foot_96', { foot: true }, 96], ['dpipe_foot_top_96', { foot: true, top: true }, 96], ['dpipe_40', { h: 1 }, 40], ['dpipe_top_40', { h: 1, top: true }, 40]]) {
      out.push(split(n, () => T.downpipe({ h: 2.4, ...o }), { [n]: left }, { fp: [1, 1], h }));
    }
    out.push(split('vine_root', () => T.wallVine({ root: true, seed: 5 }), { vine_root: left }, { fp: [1, 1], h: 96 }));
    out.push(split('vine_up', () => T.wallVine({ root: false, seed: 8 }), { vine_up: left }, { fp: [1, 1], h: 96 }));
    out.push(split('wall_lamp', () => T.wallLamp(), { wall_lamp: left }, { fp: [1, 1], h: 96 }), split('wall_lamp_lit', () => T.wallLamp({ lit: true }), { wall_lamp_lit: left }, { fp: [1, 1], h: 96 }));
    // The walls under the lower houses' roofs (lowRoofs' `down`), in the lowhouses' three plasters.
    for (const [n, c] of [['white', '#ece6d8'], ['ochre', '#e4b870'], ['rose', '#e4a898']]) {
      out.push(split(`low_${n}`, () => T.lowWall(c), { [`low_${n}_s`]: left, [`low_${n}_e`]: right }, { trimTop: true, fp: [1, 1], h: 40 }));
      out.push(split(`low_${n}_s_win`, () => T.lowWall(c, { window: true }), { [`low_${n}_s_win`]: left }, { trimTop: true, fp: [1, 1], h: 40 }));
    }
    out.push(split('retain',() => retainingWall(1), { retain_s: left, retain_e: right }, { trimTop: true, fp: [1, 1], h: 40 }));
    // ---- Supports (S.foundation stacks them): rubble and plaster foundation courses, a stepped footing,
    // an arcade arch (80 px), and a freestanding pier with its cap.
    out.push(split('rubble', () => T.rubbleWall(), { rubble_s: left, rubble_e: right }, { trimTop: true, fp: [1, 1], h: 40 }));
    for (const [name, P] of Object.entries(T.PLASTERS)) {
      out.push(split(`base_${name}`, () => T.baseWall(P.wall), { [`base_${name}_s`]: left, [`base_${name}_e`]: right }, { trimTop: true, fp: [1, 1], h: 40 }));
      out.push(split(`base_${name}_s_win`, () => T.baseWall(P.wall, { window: true }), { [`base_${name}_s_win`]: left }, { trimTop: true, fp: [1, 1], h: 40 }));
    }
    out.push(split('footing', () => T.footingWall(), { footing_s: (p, sx) => sx < 4, footing_e: (p, sx) => sx >= -4 }, { trimTop: true, fp: [1, 1], h: 40 }));
    out.push(split('arcade_s', () => T.archWall(), { arcade_s: left }, { trimTop: true, fp: [1, 1], h: 80 }));
    out.push(split('arcade_e', () => place(T.archWall(), { rz: -PI / 2 }), { arcade_e: right }, { trimTop: true, fp: [1, 1], h: 80 }));
    out.push(prop('pier', () => T.pierCourse(), [1, 1], 40), prop('pier_cap', () => T.pierCourse({ cap: true }), [1, 1], 40));
    // Retaining walls dressed: the top course with a coping matching the street parapets, an end pier,
    // a rusticated plinth for a house's foot, and a blind arcade (80 px) so a two- or three-storey wall
    // reads built, not dammed. (Buttresses broke up in the engine's 32 px columns; the arcade does the job.)
    const tall = (n, h, build, keep) => split(n, build, { [n]: keep }, { trimTop: true, fp: [1, 1], h });
    out.push(frame('retain_cap_s', () => T.retainCap('s'), { post: POST.arch, fp: [1, 1], h: 40 }), frame('retain_cap_e', () => T.retainCap('e'), { post: POST.arch, fp: [1, 1], h: 40 }));
    out.push(tall('retain_pier_s', 40, () => T.retainPier('s'), (p, sx) => sx < 12), tall('retain_pier_e', 40, () => T.retainPier('e'), (p, sx) => sx >= -12));
    out.push(split('rustic', () => T.rusticWall(), { rustic_s: (p, sx) => sx < 2, rustic_e: (p, sx) => sx >= -2 }, { trimTop: false, fp: [1, 1], h: 40 }));
    for (const f of ['s', 'e']) {
      out.push(tall(`blind_arcade_${f}`, 80, () => T.blindArcade(f), f === 's' ? left : right));
    }
    out.push(split('quay', () => T.quayWall(1), { quay_s: left, quay_e: right }, { trimTop: true, fp: [1, 1], h: 40 }));

    // ---- Roofs and domes
    out.push(arch('lip_x', () => T.roofLip('x'), [1, 1], 9), arch('lip_y', () => T.roofLip('y'), [1, 1], 9));
    for (let w = 1; w <= 6; w++) for (let d = 1; d <= 6; d++) out.push(arch(`hip_${w}x${d}`, () => T.hipRoof(w, d, { seed: w * 3 + d }), [w, d], 22));
    out.push(prop('dome_1x1', () => T.dome(0.42, { drum: 0.25 }), [1, 1], 30));
    out.push(prop('dome_2x2', () => T.dome(0.9), [2, 2], 56));

    // ---- Stairs, descending one 40 px step-run across the tile, in each direction
    const flight = () => move(stairFlight(1, { below: 0 }), 0, 0, 1);
    out.push(arch('stairs_down', () => flight(), [1, 1], 40));
    out.push(arch('stairs_up', () => place(flight(), { rz: PI }), [1, 1], 40));
    out.push(arch('stairs_left', () => place(flight(), { rz: PI / 2 }), [1, 1], 40));
    out.push(arch('stairs_right', () => place(flight(), { rz: -PI / 2 }), [1, 1], 40));

    // ---- Street furniture
    out.push(prop('lamp', () => T.streetLamp(), [1, 1], 110), prop('lamp_lit', () => T.streetLamp({ lit: true }), [1, 1], 110));
    out.push(prop('bench', () => bench(), [2, 1], 18));
    out.push(prop('pot_geranium', () => pot({ plant: 'geranium', r: 0.2, h: 0.34, seed: 31 }), [1, 1], 24));
    out.push(prop('pot_bay', () => T.bayPot(), [1, 1], 50));
    out.push(prop('crate', () => T.crate(), [1, 1], 20), prop('barrel', () => T.barrel(), [1, 1], 32));
    for (const [n, c] of [['coral', '#d05848'], ['blue', '#3a6cc0'], ['green', '#5e8a58']]) {
      out.push(prop(`awning_${n}`, () => T.awning(c), [1, 1], 100, { shadow: true }));
      out.push(prop(`sign_${n}`, () => T.hangingSign(c), [1, 1], 96));
    }
    out.push(prop('railing_x', () => T.railing('x'), [1, 1], 36), prop('railing_y', () => T.railing('y'), [1, 1], 36));
    out.push(prop('laundry_3', () => T.laundryLine(3, { seed: 3 }), [3, 1], 130, { shadow: false }));
    out.push(prop('laundry_4', () => T.laundryLine(4, { seed: 4 }), [4, 1], 130, { shadow: false }));
    out.push(prop('bridge_y', () => T.bridge(), [2, 4], 54));
    out.push(prop('mooring_post', () => T.mooringPost(), [1, 1], 26));
    // ---- On flat roofs (house() scatters them): chimneys, a Moonshine basin, a water tank, a hatch.
    out.push(prop('roof_chimney_0', () => T.roofChimney({ seed: 1 }), [1, 1], 54), prop('roof_chimney_1', () => T.roofChimney({ seed: 5 }), [1, 1], 54));
    out.push(prop('roof_basin', () => T.roofBasin(), [1, 1], 8), prop('roof_tank', () => T.roofTank(), [1, 1], 46), prop('roof_hatch', () => T.roofHatch(), [1, 1], 7));
    out.push(prop('roof_room', () => T.roofRoom(), [1, 1], 62), prop('roof_room_green', () => T.roofRoom({ door: '#4a7048' }), [1, 1], 62));
    out.push(prop('roof_pergola', () => T.roofPergola(), [2, 1], 66), prop('roof_washing', () => T.roofWashing(), [2, 1], 52));
    out.push(prop('roof_stack', () => T.roofStack(), [1, 1], 82), prop('roof_stack_low', () => T.roofStack({ h: 1.1 }), [1, 1], 58));
    for (const e of ['n', 's', 'e', 'w']) out.push(prop(`rail_${e}`, () => T.roofRail(e), [1, 1], 36, { shadow: false }));
    // ---- The walls beside a flight of steps, sloping with it, and the newel posts at their ends.
    out.push(arch('flight_side', () => T.flightSide(), [1, 1], 110, { shadow: false }));
    out.push(arch('flight_side_foot', () => T.flightSide({ foot: true }), [1, 1], 70, { shadow: false }));
    out.push(prop('flight_newel', () => T.flightNewel(), [1, 1], 36));
    return out;
  },
  anims: {
    water: { frames: ['water_0', 'water_1', 'water_2'], ms: 300 },
    water_n: { frames: ['water_n_0', 'water_n_1', 'water_n_2'], ms: 300 },
    water_w: { frames: ['water_w_0', 'water_w_1', 'water_w_2'], ms: 300 },
    ...Object.fromEntries(['', '_n', '_w'].flatMap((e) => Array.from({ length: 16 }, (_, p) => [`water${e}_p${p}`, { frames: [0, 1, 2].map((i) => `water${e}_p${p}_${i}`), ms: 300 }]))),
  },
};
void union;
