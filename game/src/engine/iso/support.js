// The "nothing floats" check for hand-built isometric maps (tests/iso-support.spec.js;
// moonshine.view.supportSurvey(moonshine.world) from the console). The
// client: unreachable architecture that ends in mid-air reads as nonsense,
// like the black void. Every piece's visible lower edge must meet something.
//
// First, by height: each scene and backdrop piece stands on its footprint's
// cells from its base height z up to z + its height (the frame's h). Only
// south and east faces show, so only lower edges on a footprint's south row
// and east column can be seen. Such an edge meets the ground when the cell
// in front has ground (a floor or a top) at the piece's base height, or
// something there rises through it. Otherwise the pieces on the piece's own
// cell, merged (a wall's storeys, a foundation, a retaining wall, a rock
// base), must reach down to the ground in front (with nothing in front, the
// lowest ground in the scene). Where they don't, the column's lowest edge
// is a candidate.
//
// Then, by what shows: every piece is drawn in the renderer's order into a
// map-wide buffer, each in a color of its own. Just below a candidate edge,
// a piece drawn earlier (behind it) or nothing (the sky) means the edge
// hangs in view; a piece drawn later (in front) hides it. Only edges a
// camera view from a reachable tile can see count.
//
// Also: two big standing pieces (2×2 or more, layer 1, over 40 px tall: a
// shack, a landmark, a house block) whose volumes overlap.

import { proj, HW, HH, ISO_H } from './project.js';
import { isoSheet } from './sprites.js';

const TOL = 8; // px of height either way that still meet
// Pitched roofs and domes aren't ground: nothing stands on them, and they
// don't carry a wall down (a frame named for one; flat roofs are ground).
const PITCHED = /hip|gable|pent|dome/;
const PROBE = 4; // px below an edge where the check looks

function frameOf(d) {
  const sheet = isoSheet(d.s);
  if (!sheet) return null;
  const a = sheet.m.anims && sheet.m.anims[d.f];
  return sheet.frame(a ? a.frames[0] : d.f);
}

// A frame's shape as solid white (alpha over half: in; under: out).
const shapes = new WeakMap();
function shapeOf(f) {
  let c = shapes.get(f.img);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = f.img.width;
  c.height = f.img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(f.img, 0, 0);
  const im = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < im.data.length; i += 4) {
    const on = im.data[i + 3] >= 128;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
    im.data[i + 3] = on ? 255 : 0;
  }
  g.putImageData(im, 0, 0);
  shapes.set(f.img, c);
  return c;
}

// Each drawn piece, in drawing order: { d, strip, f, z0, z1, i } (i from 1).
function solids(order) {
  const out = [];
  for (const { d, strip, backdrop } of order) {
    const f = frameOf(d);
    if (!f) continue;
    const h = f.hpx || Math.max(0, f.ay - HH);
    out.push({ d, strip: strip || null, backdrop: !!backdrop, f, z0: d.z, z1: d.z + h, i: out.length + 1, pitched: PITCHED.test(d.f) });
  }
  return out;
}

// The ranges on each cell, "x,y" -> [[z0, z1, solid], ...].
function byCell(all) {
  const cells = new Map();
  for (const s of all) {
    const d = s.d;
    for (let y = d.y0; y < d.y0 + d.fd; y++) {
      for (let x = d.x0; x < d.x0 + d.fw; x++) {
        const k = `${x},${y}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push([s.z0, s.z1, s]);
      }
    }
  }
  return cells;
}

// From hi down, how low do `ranges` reach without a gap over TOL? With the
// piece at the bottom.
function reachDown(ranges, hi) {
  const rs = ranges.filter(([, b]) => b >= -1e9).sort((p, q) => q[1] - p[1] || p[0] - q[0]);
  let reach = hi;
  let bottom = null;
  for (let more = true; more;) {
    more = false;
    for (const [a, b, s] of rs) {
      if (s.pitched) continue;
      if (a < reach - 0.5 && b >= reach - TOL) { reach = a; bottom = s; more = true; }
    }
  }
  return { reach, bottom };
}

// order: [{ d, strip }] in drawing order (backdrop, floors, standing).
// views: map-px rects a camera can show. Returns
// [{ kind: 'hanging', piece, backdrop, z, cell, side, ground, edge: [[x, y], [x, y]] }]
// and [{ kind: 'intersect', piece, other, z, cell, edge }].
export function supportFailures(renderer, order, views) {
  const ox = renderer.ox;
  const all = solids(order);
  const cells = byCell(all);
  const floorsZ = all.filter((s) => s.d.layer < 0.1).map((s) => s.z0);
  const bedrock = floorsZ.length ? Math.min(...floorsZ) : 0;
  const inViews = (pts) => {
    const x0 = Math.min(...pts.map((p) => p[0]));
    const x1 = Math.max(...pts.map((p) => p[0]));
    const y0 = Math.min(...pts.map((p) => p[1]));
    const y1 = Math.max(...pts.map((p) => p[1]));
    return views.some((v) => x1 > v.x && x0 < v.x + v.w && y1 > v.y && y0 < v.y + v.h);
  };

  // By height: candidate lower edges, one per cell, side, and column bottom.
  const cand = new Map();
  for (const s of all) {
    const d = s.d;
    if (d.layer > 0 && d.layer < 0.1) continue; // decals lie on a floor
    const edges = [];
    for (let x = d.x0; x < d.x0 + d.fw; x++) edges.push([x, d.y0 + d.fd - 1, 's', x, d.y0 + d.fd]);
    for (let y = d.y0; y < d.y0 + d.fd; y++) edges.push([d.x0 + d.fw - 1, y, 'e', d.x0 + d.fw, y]);
    for (const [cx, cy, side, nx, ny] of edges) {
      const front = cells.get(`${nx},${ny}`) || [];
      // Ground in front at the base, or a piece there rising through it and hiding the edge.
      const meets = ([a, b, o]) => (o.pitched ? a <= s.z0 - TOL && b >= s.z0 + TOL : a <= s.z0 + TOL && b >= s.z0 - TOL);
      if (front.some(meets)) continue;
      const below = front.filter(([, b, o]) => !o.pitched && b <= s.z0 + TOL).map(([, b]) => b);
      const ground = below.length ? Math.max(...below) : bedrock;
      if (ground >= s.z0 - TOL) continue;
      const { reach, bottom } = reachDown(cells.get(`${cx},${cy}`) || [], s.z0);
      if (reach <= ground + TOL) continue; // shored up to the ground
      // Is there ground in front at the column's foot? Then it meets it.
      if (front.some(([a, b, o]) => !o.pitched && a <= reach + TOL && b >= reach - TOL)) continue;
      const key = `${cx},${cy},${side},${reach}`;
      if (cand.has(key)) continue;
      const foot = bottom || s;
      const e = side === 's' ? [[cx, cy + 1], [cx + 1, cy + 1]] : [[cx + 1, cy], [cx + 1, cy + 1]];
      const edge = e.map(([gx, gy]) => { const q = proj(gx, gy, reach, ox); return [q.x, q.y]; });
      if (!inViews(edge.map(([x, y]) => [x, y + PROBE]))) continue;
      cand.set(key, { kind: 'hanging', piece: `${foot.d.s}:${foot.d.f}`, solid: foot, backdrop: foot.backdrop, z: reach, cell: [cx, cy], side, ground, edge });
    }
  }

  // By what shows: who's drawn just below each candidate edge?
  const out = [];
  if (cand.size) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const v of views) { x0 = Math.min(x0, v.x); y0 = Math.min(y0, v.y); x1 = Math.max(x1, v.x + v.w); y1 = Math.max(y1, v.y + v.h); }
    const W = Math.ceil(x1 - x0);
    const H = Math.ceil(y1 - y0);
    const ids = document.createElement('canvas');
    ids.width = W;
    ids.height = H;
    const g = ids.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = false;
    const tint = document.createElement('canvas');
    const tg = tint.getContext('2d');
    for (const s of all) {
      const q = proj(s.d.x, s.d.y, s.d.z, ox);
      let sx = 0;
      let sw = s.f.img.width;
      if (s.strip) {
        sx = Math.max(0, Math.round(s.f.ax + s.strip[0]));
        sw = Math.min(s.f.img.width, Math.round(s.f.ax + s.strip[1])) - sx;
        if (sw <= 0) continue;
      }
      const dx = Math.round(q.x - s.f.ax) - x0 + sx;
      const dy = Math.round(q.y - s.f.ay) - y0;
      if (dx > W || dy > H || dx + sw < 0 || dy + s.f.img.height < 0) continue;
      if (tint.width < s.f.img.width) tint.width = s.f.img.width;
      if (tint.height < s.f.img.height) tint.height = s.f.img.height;
      tg.globalCompositeOperation = 'copy';
      tg.fillStyle = `rgb(${s.i & 255}, ${(s.i >> 8) & 255}, ${(s.i >> 16) & 255})`;
      tg.fillRect(0, 0, sw, s.f.img.height);
      tg.globalCompositeOperation = 'destination-in';
      tg.drawImage(shapeOf(s.f), sx, 0, sw, s.f.img.height, 0, 0, sw, s.f.img.height);
      g.drawImage(tint, 0, 0, sw, s.f.img.height, dx, dy, sw, s.f.img.height);
    }
    const px = g.getImageData(0, 0, W, H).data;
    const idAt = (x, y) => {
      const ix = Math.round(x - x0);
      const iy = Math.round(y - y0);
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) return -1; // off every view
      const k = (iy * W + ix) * 4;
      return px[k + 3] ? px[k] | (px[k + 1] << 8) | (px[k + 2] << 16) : 0;
    };
    for (const c of cand.values()) {
      // Along the edge, PROBE px below it: behind it (drawn before its column's foot) or nothing?
      let behind = 0;
      let n = 0;
      for (let t = 0.15; t < 0.9; t += 0.1) {
        const x = c.edge[0][0] + (c.edge[1][0] - c.edge[0][0]) * t;
        const y = c.edge[0][1] + (c.edge[1][1] - c.edge[0][1]) * t + PROBE;
        const id = idAt(x, y);
        if (id < 0) continue;
        n++;
        if (id < c.solid.i) behind++;
      }
      if (n && behind * 2 > n) {
        const { solid, ...f } = c;
        out.push(f);
      }
    }
  }

  // Big pieces passing through each other.
  // (Each piece once: a long one is in the drawing order once per screen column.)
  const once = new Set();
  // (Not roofs: a thin piece laid over a block is a roof, not a clash.)
  const big = all.filter((s) => s.d.layer >= 1 && s.d.fw >= 2 && s.d.fd >= 2 && s.z1 - s.z0 > 40 && !once.has(s.d) && once.add(s.d));
  for (let i = 0; i < big.length; i++) {
    for (let j = i + 1; j < big.length; j++) {
      const a = big[i].d;
      const b = big[j].d;
      const ix0 = Math.max(a.x0, b.x0);
      const ix1 = Math.min(a.x0 + a.fw, b.x0 + b.fw);
      const iy0 = Math.max(a.y0, b.y0);
      const iy1 = Math.min(a.y0 + a.fd, b.y0 + b.fd);
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      if (Math.min(big[i].z1, big[j].z1) - Math.max(big[i].z0, big[j].z0) <= TOL) continue;
      const q = proj((ix0 + ix1) / 2, (iy0 + iy1) / 2, Math.max(big[i].z0, big[j].z0), ox);
      if (!inViews([[q.x - HW, q.y - HH], [q.x + HW, q.y + HH]])) continue;
      out.push({ kind: 'intersect', piece: `${a.s}:${a.f}`, other: `${b.s}:${b.f}`, zs: [big[i].z0, big[i].z1, big[j].z0, big[j].z1], z: Math.max(big[i].z0, big[j].z0), cell: [ix0, iy0], edge: [[q.x - HW, q.y], [q.x + HW, q.y]] });
    }
  }
  return out;
}

// Mark failures on a 640×480 frame drawn with camera (cx, cy): each hanging
// edge as a magenta line with a band of magenta under it; intersections as a
// magenta cross.
export function markFailures(ctx, failures, cx, cy) {
  ctx.save();
  ctx.strokeStyle = '#ff00ff';
  ctx.fillStyle = 'rgba(255, 0, 255, 0.45)';
  ctx.lineWidth = 3;
  for (const f of failures) {
    const [a, b] = f.edge.map(([x, y]) => [x - cx, y - cy]);
    if (f.kind === 'intersect') {
      const mx = (a[0] + b[0]) / 2;
      ctx.beginPath();
      ctx.moveTo(mx - 10, a[1] - 10); ctx.lineTo(mx + 10, a[1] + 10);
      ctx.moveTo(mx + 10, a[1] - 10); ctx.lineTo(mx - 10, a[1] + 10);
      ctx.stroke();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(b[0], Math.min(b[1] + 14, ISO_H)); ctx.lineTo(a[0], Math.min(a[1] + 14, ISO_H)); ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  ctx.restore();
}
