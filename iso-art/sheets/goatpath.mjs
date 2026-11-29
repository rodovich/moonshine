// The Goat Path's hillside (models/goatpath.mjs): the whole cliff, the path, the shore and
// what the camera sees past the map's edges, rendered as one piece of ground and cut by where
// each pixel's ray hit it:
//   t_<x>_<y> [1,1] .... the ground of map tile (x, y) (every tile of the 16 × 42 map), its top
//                        and the faces and plants standing on it, anchored at the tile's center
//                        at z 0. Draw them all as floors (layer just above 0): they never
//                        overlap, and no ground stands in front of anyone's feet.
//   b_<i>_<j> .......... the same ground past the map's edges, in 128 px screen chunks, all
//                        anchored at tile (60, 60) at z 0 (draw them in the backdrop).
//   cave_0..3 [1,1] .... the sea cave's mouth at (1, 37) with the tide running in (anim cave):
//                        only the mouth's own pixels, over t_1_37.
// Where the ground goes under the sea (z -40) and on the quay's paving (x 9+, rows 39-41) the
// pieces are empty: the scene puts town:water and town:pave there.

import { render } from '../lib/render.mjs';
import { toImage, trim } from '../lib/post.mjs';
import { GOAT_LAYOUT as GL } from '../../game/src/content/act2/goat_path-iso.js';

const CH = 128; // chunk size, px
const SS = 2;
const BX = 60, BY = 60; // the backdrop chunks' anchor tile

const tileAnchor = (x, y) => [(x - y) * 32, (x + y + 1) * 16];

function chunks() {
  const rects = GL.views(24);
  const x0 = Math.floor(Math.min(...rects.map((r) => r[0])) / CH), x1 = Math.ceil(Math.max(...rects.map((r) => r[2])) / CH);
  const y0 = Math.floor(Math.min(...rects.map((r) => r[1])) / CH), y1 = Math.ceil(Math.max(...rects.map((r) => r[3])) / CH);
  const out = [];
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const a = [i * CH, j * CH, (i + 1) * CH, (j + 1) * CH];
    if (rects.some((r) => r[0] < a[2] && r[2] > a[0] && r[1] < a[3] && r[3] > a[1])) out.push([i, j]);
  }
  return out;
}

/** Split a rendered frame's image into pieces by tag: name → keep(tag). */
function cut(fr, img, pieces) {
  const out = [];
  for (const { name, keep, anchor } of pieces) {
    const data = new Uint8Array(img.data.length);
    let any = false;
    for (let i = 0; i < fr.w * fr.h; i++) {
      if (!img.data[i * 4 + 3] || !keep(fr.px[i].tag)) continue;
      data.set(img.data.subarray(i * 4, i * 4 + 4), i * 4);
      any = true;
    }
    if (!any) continue;
    out.push({ name, img: trim({ w: fr.w, h: fr.h, ax: fr.ax + anchor[0], ay: fr.ay + anchor[1], data }), fp: [1, 1], h: 0 });
  }
  return out;
}

const tileOfTag = (t) => {
  if (t === 'C') return [GL.CAVE[0], GL.CAVE[1]];
  if (t === 'S' || t === 'Q' || !t) return null;
  const [x, y] = t.split(',').map(Number);
  return [x, y];
};
const inMap = (x, y) => x >= 0 && y >= 0 && x < GL.W && y < GL.H;

export default {
  name: 'goatpath',
  frames: () => {
    const jobs = chunks().map(([i, j]) => ({
      name: `chunk_${i}_${j}`,
      async render() {
        const { hillside } = await import('../models/goatpath.mjs');
        const fr = render(hillside(), { ss: SS, rect: [i * CH, j * CH, CH, CH], shadowMaxT: 8 });
        const img = toImage(fr);
        const tiles = new Set();
        for (const p of fr.px) { const t = tileOfTag(p.tag); if (t && inMap(t[0], t[1])) tiles.add(`${t[0]},${t[1]}`); }
        const pieces = [...tiles].map((k) => {
          const [x, y] = k.split(',').map(Number);
          return { name: `t_${x}_${y}`, keep: (tg) => { const t = tileOfTag(tg); return t && t[0] === x && t[1] === y; }, anchor: tileAnchor(x, y) };
        });
        pieces.push({ name: `b_${i}_${j}`, keep: (tg) => { const t = tileOfTag(tg); return t && !inMap(t[0], t[1]); }, anchor: tileAnchor(BX, BY) });
        // The quay's top past the map's edge: under the backdrop's paving (anchored at tile
        // (-60, -60), so it sorts first), filling the seams between the paving and the rock.
        pieces.push({ name: `bq_${i}_${j}`, keep: (tg) => tg === 'Q', anchor: tileAnchor(-BX, -BY) });
        return cut(fr, img, pieces);
      },
    }));
    // The cave's mouth, four times as the tide runs in (the brass glints in frames 1-2).
    const [cx, cy] = GL.CAVE, [ax, ay] = tileAnchor(cx, cy);
    for (let f = 0; f < 4; f++) {
      jobs.push({
        name: `cave_${f}`,
        async render() {
          const { hillside } = await import('../models/goatpath.mjs');
          const fr = render(hillside({ tide: f / 4, glint: f === 1 || f === 2 }), { ss: SS, rect: [ax - 64, ay - 48, 112, 128], shadowMaxT: 8 });
          const img = toImage(fr);
          return cut(fr, img, [{ name: `cave_${f}`, keep: (tg) => tg === 'C', anchor: [ax, ay] }]);
        },
      });
    }
    return jobs;
  },
  // Pieces of one tile from several chunks become one frame; every map tile gets a frame.
  assemble(outs) {
    const byName = new Map();
    for (const o of outs) { if (!byName.has(o.name)) byName.set(o.name, []); byName.get(o.name).push(o); }
    const names = [];
    for (let y = 0; y < GL.H; y++) for (let x = 0; x < GL.W; x++) names.push(`t_${x}_${y}`);
    for (const [i, j] of chunks()) names.push(`b_${i}_${j}`, `bq_${i}_${j}`);
    for (const n of names) if (!byName.has(n)) byName.set(n, [{ name: n, img: { w: 1, h: 1, ax: 0, ay: 0, data: new Uint8Array(4) }, fp: [1, 1], h: 0 }]);
    const res = [];
    for (const [name, parts] of byName) {
      if (parts.length === 1) { res.push(parts[0]); continue; }
      // Union box, relative to the anchor.
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      for (const p of parts) { l = Math.min(l, -p.img.ax); t = Math.min(t, -p.img.ay); r = Math.max(r, p.img.w - p.img.ax); b = Math.max(b, p.img.h - p.img.ay); }
      const w = r - l, h = b - t, data = new Uint8Array(w * h * 4);
      for (const p of parts) {
        const ox = -p.img.ax - l, oy = -p.img.ay - t;
        for (let yy = 0; yy < p.img.h; yy++) for (let xx = 0; xx < p.img.w; xx++) {
          const si = (yy * p.img.w + xx) * 4;
          if (!p.img.data[si + 3]) continue;
          data.set(p.img.data.subarray(si, si + 4), ((yy + oy) * w + xx + ox) * 4);
        }
      }
      res.push({ name, img: { w, h, ax: -l, ay: -t, data }, fp: [1, 1], h: 0 });
    }
    return res;
  },
  anims: { cave: { frames: ['cave_0', 'cave_1', 'cave_2', 'cave_3'], ms: 300 } },
};
