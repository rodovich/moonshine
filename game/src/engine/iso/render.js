// The isometric renderer: draws the world's grid as floors, blocks, faces,
// overhead slabs, and characters, sorted back to front; cuts away walls
// that would hide Cheryl; and keeps what it drew for picking.
//
// Until the isometric art lands, tiles are the SNES tiles themselves,
// sheared onto the diamond tops and wall faces, and characters are their
// SNES sprites at 2×. iso/sprites.js swaps in real art per sheet when it
// exists.

import { TILE, TileMap } from '../tilemap.js';
import { colorOf } from '../art.js';
import { safeCall, isInteractable } from '../world.js';
import { ISO_W, ISO_H, HW, HH, TW, TH, proj, inDiamond } from './project.js';
import { convertMap } from './convert.js';
import { isoFrameFor, isoSheet, isoFrameForSheet } from './sprites.js';

const warnedFrames = new Set();

const SPRITE_SCALE = 2; // SNES sprites as stand-ins
const SLAB_Z = 64;
// Walls and slabs in front of Cheryl within this far (screen px) of her are cut away.
const CUT_X = 112;
const CUT_Y = 80; // overhead tiles float this high above their floor
const SHADE = { top: 1, south: 0.8, east: 0.62 };
// A hand-built map's camera may rise this far above its highest floor (two storeys).
const BOUNDS_ABOVE = 240;
// ...and this far below its lowest row's front (a stair down past the edge, the Court's squeeze).
const BOUNDS_BELOW = 96;

let nextId = 1;
const idOf = (img) => img.__isoId || (img.__isoId = nextId++);

// ---- Texture caches ------------------------------------------------------

const cache = new Map();
function cached(key, make) {
  let c = cache.get(key);
  if (!c) {
    c = make();
    cache.set(key, c);
    if (cache.size > 6000) cache.delete(cache.keys().next().value);
  }
  return c;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return c;
}

function darken(ctx, w, h, k) {
  if (k >= 1) return;
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = `rgba(16, 12, 28, ${1 - k})`;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
}

// Several 16×16 tile images drawn over each other.
function composite(imgs) {
  imgs = imgs.filter(Boolean);
  if (imgs.length <= 1) return imgs[0] || null;
  return cached(`c${imgs.map(idOf).join(',')}`, () => {
    const c = canvas(TILE, TILE);
    const ctx = c.getContext('2d');
    for (const i of imgs) ctx.drawImage(i, 0, 0);
    return c;
  });
}

// A tile image sheared onto a 64×32 floor diamond.
function diamond(img, shade = 1) {
  return cached(`d${idOf(img)}:${shade}`, () => {
    const c = canvas(TW, TH);
    const ctx = c.getContext('2d');
    ctx.setTransform(TW / 2 / img.width, TH / 2 / img.height, -TW / 2 / img.height, TH / 2 / img.height, TW / 2, 0);
    ctx.drawImage(img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    darken(ctx, TW, TH, shade);
    return c;
  });
}

// A stack of tile images (top to bottom) on a wall face `h` px tall. `side`
// 'south' runs down-right from its left corner, 'east' up-right.
function face(imgs, h, side) {
  const shade = SHADE[side];
  return cached(`f${imgs.map(idOf).join(',')}:${h}:${side}`, () => {
    const c = canvas(HW, HH + h);
    const ctx = c.getContext('2d');
    const per = h / imgs.length;
    imgs.forEach((img, i) => {
      const y0 = i * per;
      // x across the face (img px -> 2 px right, ±1 px down); y down the face.
      if (side === 'south') ctx.setTransform(HW / img.width, HH / img.width, 0, per / img.height, 0, y0);
      else ctx.setTransform(HW / img.width, -HH / img.width, 0, per / img.height, 0, HH + y0);
      ctx.drawImage(img, 0, 0);
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    darken(ctx, c.width, c.height, shade);
    return c;
  });
}

function plainFace(color, h, side) {
  return cached(`p${color}:${h}:${side}`, () => {
    const c = canvas(HW, HH + h);
    const ctx = c.getContext('2d');
    ctx.fillStyle = color;
    ctx.beginPath();
    if (side === 'south') { ctx.moveTo(0, 0); ctx.lineTo(HW, HH); ctx.lineTo(HW, HH + h); ctx.lineTo(0, h); }
    else { ctx.moveTo(0, HH); ctx.lineTo(HW, 0); ctx.lineTo(HW, h); ctx.lineTo(0, HH + h); }
    ctx.fill();
    darken(ctx, c.width, c.height, SHADE[side]);
    return c;
  });
}

let shadowImg = null;
function shadow() {
  if (shadowImg) return shadowImg;
  shadowImg = canvas(28, 12);
  const ctx = shadowImg.getContext('2d');
  ctx.fillStyle = 'rgba(32, 24, 40, 0.38)';
  ctx.beginPath();
  ctx.ellipse(14, 6, 13, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  return shadowImg;
}

// ---- Static layers -------------------------------------------------------

// Pieces that never move (a map's floors, its standing pieces, its
// backdrop), drawn into map-space tiles CHUNK px square, which each frame
// copies to the screen: one drawImage per tile instead of one per piece. A
// tile holds every piece that touches it, drawn in their order, so it's the
// same picture as drawing them one by one. A tile with animated pieces
// (water) has a canvas for each state of its animations (water's three
// frames). After each frame, tiles just off screen and the coming states of
// the ones on it are drawn ahead, a little at a time, so walking rarely
// waits for one. Until every sheet has loaded, the layer isn't ready and
// its pieces are drawn live.
//
// Entries are drawables, or items { d, strip } (a long piece drawn in
// screen columns, each sorted on its own: here, in their order).
const CHUNK = 256;
// Drawing tiles ahead: until this long after the frame began (its spare
// time, on a fast device), and at least PREFETCH_MIN_MS.
const PREFETCH_UNTIL_MS = 10;
const PREFETCH_MIN_MS = 1;
const MAX_CANVASES = 256; // across all layers (256 KB each: 64 MB at most), oldest dropped first
const canvasLru = new Map(); // canvas -> { tile, key }, in last-used order

class StaticLayer {
  constructor(renderer, list, { bleed = false, pickable = true, unpickable = null } = {}) {
    this.r = renderer;
    this.list = list;
    this.unpickable = unpickable; // (drawables drawn here that take no clicks: the backdrop)
    this.bleed = bleed; // floors (layer 0) bleed a pixel up and down underneath (seams)
    this.pickable = pickable;
    this.items = null;
  }

  // Each piece's frame and place in map px, and the tiles each touches;
  // false until the art has loaded.
  ready() {
    if (this.items) return true;
    for (const e of this.list) {
      const sheet = isoSheet((e.d || e).s);
      if (!sheet || !sheet.ready) return false;
    }
    const ox = this.r.ox;
    this.items = [];
    this.tiles = new Map();
    for (const e of this.list) {
      const d = e.d || e;
      const strip = e.d ? e.strip || null : null;
      const sheet = isoSheet(d.s);
      const anim = sheet.m.anims && sheet.m.anims[d.f] ? d.f : null;
      const f = sheet.frame(anim ? sheet.m.anims[d.f].frames[0] : d.f);
      if (!f) continue; // (drawDrawable warns about it when drawn live)
      const q = proj(d.x, d.y, d.z, ox);
      const it = { e, d, strip, sheet, anim, f, qx: q.x, qy: q.y, topZ: d.z + (f.hpx || Math.max(0, f.ay - HH)) };
      this.items.push(it);
      const pad = anim ? 16 : 1; // (bleed; an animation's frames may differ a little in size)
      let left = q.x - f.ax;
      let right = left + f.img.width;
      if (strip) { left = Math.max(left, q.x + strip[0]); right = Math.min(right, q.x + strip[1]); }
      if (right <= left) continue;
      const x0 = Math.floor((left - pad) / CHUNK);
      const x1 = Math.floor((right + pad) / CHUNK);
      const y0 = Math.floor((q.y - f.ay - pad) / CHUNK);
      const y1 = Math.floor((q.y - f.ay + f.img.height + pad) / CHUNK);
      for (let X = x0; X <= x1; X++) {
        for (let Y = y0; Y <= y1; Y++) {
          const k = `${X},${Y}`;
          let t = this.tiles.get(k);
          if (!t) this.tiles.set(k, (t = { X, Y, items: [], anims: [], canvases: new Map(), jobs: new Map() }));
          t.items.push(it);
          if (anim && !t.anims.some((a) => a.sheet === sheet && a.name === anim)) t.anims.push({ sheet, name: anim });
        }
      }
    }
    return true;
  }

  // The pieces that take clicks (not the unpickable ones), once.
  clickable() {
    if (!this.pickItems) this.pickItems = this.unpickable ? this.items.filter((it) => !this.unpickable.has(it.d)) : this.items;
    return this.pickItems;
  }

  frameOf(it, ms) {
    return it.anim ? it.sheet.frameAt(it.anim, ms) || it.f : it.f;
  }

  // A tile's state at ms: its animations' current frames ('' if none).
  stateKey(t, ms) {
    let k = '';
    for (const a of t.anims) k += `${(a.sheet.frameAt(a.name, ms) || {}).name}|`;
    return k;
  }

  // Draw item `it` at its frame for ms on g, with map px (x0, y0) at g's origin.
  paint(g, it, ms, x0, y0, dy = 0) {
    const f = this.frameOf(it, ms);
    const x = Math.round(it.qx - f.ax) - x0;
    const y = Math.round(it.qy - f.ay) - y0 + dy;
    if (!it.strip) { g.drawImage(f.img, x, y); return; }
    const sx0 = Math.max(0, Math.round(f.ax + it.strip[0]));
    const sx1 = Math.min(f.img.width, Math.round(f.ax + it.strip[1]));
    if (sx1 > sx0) g.drawImage(f.img, sx0, 0, sx1 - sx0, f.img.height, x + sx0, y, sx1 - sx0, f.img.height);
  }

  // Draw tile t's canvas for state `key` (at ms), a few pieces at a time
  // until `deadline`, resuming where it left off; the canvas when finished,
  // else null.
  build(t, ms, key, deadline = Infinity) {
    let job = t.jobs.get(key);
    if (!job) {
      const c = canvas(CHUNK, CHUNK);
      // The bleed under all the floors first (two passes of the floors), then the pieces.
      const steps = this.bleed ? [...t.items.filter((it) => it.d.layer === 0).flatMap((it) => [[it, -1], [it, 1]]), ...t.items.map((it) => [it, 0])] : t.items.map((it) => [it, 0]);
      job = { c, g: c.getContext('2d'), steps, i: 0, ms };
      t.jobs.set(key, job);
    }
    const x0 = t.X * CHUNK;
    const y0 = t.Y * CHUNK;
    while (job.i < job.steps.length) {
      const end = Math.min(job.steps.length, job.i + 8);
      for (; job.i < end; job.i++) this.paint(job.g, job.steps[job.i][0], job.ms, x0, y0, job.steps[job.i][1]);
      if (job.i < job.steps.length && performance.now() > deadline) return null;
    }
    t.jobs.delete(key);
    // What it actually covers (a tile of the front layer or the backdrop is
    // often mostly clear): blit() copies only that, and nothing if it's empty.
    const data = job.g.getImageData(0, 0, CHUNK, CHUNK).data;
    let bx0 = CHUNK;
    let by0 = CHUNK;
    let bx1 = -1;
    let by1 = -1;
    for (let y = 0; y < CHUNK; y++) {
      const row = y * CHUNK * 4;
      for (let x = 0; x < CHUNK; x++) {
        if (!data[row + x * 4 + 3]) continue;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        by1 = y;
      }
    }
    job.c.box = bx1 < 0 ? null : [bx0, by0, bx1 + 1 - bx0, by1 + 1 - by0];
    t.canvases.set(key, job.c);
    return job.c;
  }

  // Tile t's canvas for ms, finished now if need be.
  canvas(t, ms, key = this.stateKey(t, ms)) {
    let c = t.canvases.get(key);
    if (c === undefined) c = this.build(t, ms, key);
    canvasLru.delete(c);
    canvasLru.set(c, { t, key });
    this.trim();
    return c;
  }

  // Drop the least recently used canvases over the limit (drawn again if needed).
  trim() {
    while (canvasLru.size > MAX_CANVASES) {
      const [old, o] = canvasLru.entries().next().value;
      canvasLru.delete(old);
      o.t.canvases.delete(o.key);
    }
  }

  // The tiles over the screen, with `ring` more round it.
  each(ring, fn) {
    const cx = this.r.cx;
    const cy = this.r.cy;
    for (let X = Math.floor(cx / CHUNK) - ring; X * CHUNK < cx + ISO_W + ring * CHUNK; X++) {
      for (let Y = Math.floor(cy / CHUNK) - ring; Y * CHUNK < cy + ISO_H + ring * CHUNK; Y++) {
        const t = this.tiles.get(`${X},${Y}`);
        if (t && fn(t) === false) return;
      }
    }
  }

  // Copy the tiles over the screen onto ctx.
  blit(ctx, ms) {
    const cx = this.r.cx;
    const cy = this.r.cy;
    this.each(0, (t) => {
      const c = this.canvas(t, ms);
      const b = c.box;
      if (!b) return;
      // Only the part that's drawn and on screen.
      const dx = t.X * CHUNK - cx;
      const dy = t.Y * CHUNK - cy;
      const x0 = Math.max(b[0], -dx);
      const y0 = Math.max(b[1], -dy);
      const x1 = Math.min(b[0] + b[2], ISO_W - dx);
      const y1 = Math.min(b[1] + b[3], ISO_H - dy);
      if (x1 > x0 && y1 > y0) ctx.drawImage(c, x0, y0, x1 - x0, y1 - y0, dx + x0, dy + y0, x1 - x0, y1 - y0);
    });
  }

  // Each piece's rect on screen (d.rect, d.topZ), as drawing it live would set.
  place(ms) {
    const cx = this.r.cx;
    const cy = this.r.cy;
    for (const it of this.clickable()) {
      const f = this.frameOf(it, ms);
      const x = Math.round(it.qx - f.ax) - cx;
      const y = Math.round(it.qy - f.ay) - cy;
      const d = it.d;
      if (x > ISO_W || y > ISO_H || x + f.img.width < 0 || y + f.img.height < 0) { d.rect = null; continue; }
      d.topZ = it.topZ;
      d.rect = { anchorX: f.ax, x, y, w: f.img.width, h: f.img.height, img: f.img, flip: false, scale: 1 };
    }
  }

  // Does any piece have opaque pixels over screen rect r (sampled every 4 px)?
  covers(r, ms) {
    if (!this.items || !r) return false;
    const cx = this.r.cx;
    const cy = this.r.cy;
    const seen = new Set();
    for (let X = Math.floor((r.x + cx) / CHUNK); X * CHUNK < r.x + r.w + cx; X++) {
      for (let Y = Math.floor((r.y + cy) / CHUNK); Y * CHUNK < r.y + r.h + cy; Y++) {
        const t = this.tiles.get(`${X},${Y}`);
        if (!t) continue;
        for (const it of t.items) {
          if (seen.has(it)) continue;
          seen.add(it);
          const f = this.frameOf(it, ms);
          const x = Math.round(it.qx - f.ax) - cx;
          const y = Math.round(it.qy - f.ay) - cy;
          const x0 = Math.max(r.x, x);
          const y0 = Math.max(r.y, y);
          const x1 = Math.min(r.x + r.w, x + f.img.width);
          const y1 = Math.min(r.y + r.h, y + f.img.height);
          for (let py = y0; py < y1; py += 4) for (let px = x0; px < x1; px += 4) if (opaqueNear(f.img, Math.floor(px - x), Math.floor(py - y), 0)) return true;
        }
      }
    }
    return false;
  }

  // Click targets for the pieces on screen, in order (but not `skip`'s entries).
  hits(skip = null) {
    for (const it of this.clickable()) {
      if (!it.d.rect || (skip && skip.has(it.e)) || (this.unpickable && this.unpickable.has(it.d))) continue;
      this.r.hits.push({ type: 'd', d: it.d, rect: it.d.rect, strip: it.strip });
    }
  }

  // The whole layer: drawn live until ready, else copied, with its pieces'
  // rects and click targets.
  draw(ctx, ms) {
    const r = this.r;
    if (!this.ready()) {
      if (this.bleed) for (const d of this.list) if (d.layer === 0) r.drawBleed(ctx, d, ms);
      for (const d of this.list) r.drawDrawable(ctx, d, ms, false, null, this.pickable);
      return;
    }
    this.blit(ctx, ms);
    if (!this.pickable) return;
    this.place(ms);
    this.hits();
  }

  // Draw ahead until `deadline` (performance.now()): the tiles on screen and
  // round it, and the coming states of their animations.
  prefetch(ms, deadline) {
    if (!this.items) return;
    const soon = [100, 200, 300, 400, 500, 600];
    const step = (t, at) => {
      if (performance.now() > deadline) return false;
      const key = this.stateKey(t, at);
      if (t.canvases.has(key)) return true;
      const c = this.build(t, at, key, deadline);
      if (!c) return false;
      canvasLru.set(c, { t, key });
      this.trim();
      return true;
    };
    const ahead = (t) => {
      if (!step(t, ms)) return false;
      if (t.anims.length) for (const dt of soon) if (!step(t, ms + dt)) return false;
      return true;
    };
    // The tiles on screen first, then those round it nearest where the
    // camera will be in half a second at its present speed.
    const cx = this.r.cx;
    const cy = this.r.cy;
    const v = this.lastCam ? { x: cx - this.lastCam.x, y: cy - this.lastCam.y } : { x: 0, y: 0 };
    this.lastCam = { x: cx, y: cy };
    const px = cx + ISO_W / 2 + v.x * 30;
    const py = cy + ISO_H / 2 + v.y * 30;
    const on = [];
    this.each(0, (t) => { on.push(t); });
    const seen = new Set(on);
    const near = [];
    this.each(2, (t) => { if (!seen.has(t)) near.push(t); });
    const dist = (t) => Math.hypot(t.X * CHUNK + CHUNK / 2 - px, t.Y * CHUNK + CHUNK / 2 - py);
    near.sort((a, b) => dist(a) - dist(b));
    for (const t of [...on, ...near.slice(0, 24)]) if (!ahead(t)) return;
  }
}

// ---- The renderer --------------------------------------------------------

export class IsoRenderer {
  constructor() {
    this.hits = [];
    this.modelFor = null;
    this.hidden = new Set(); // entity ids the map's scene draws itself
  }

  // The map's isometric description, rebuilt when the map or its tiles change.
  model(world) {
    const m = world.map;
    if (this.modelFor !== m || this.modelVer !== (m.version || 0)) {
      this.modelFor = m;
      this.modelVer = m.version || 0;
      this.iso = convertMap(m, world.mapDef);
      this.ox = m.h * HW;
    }
    return this.iso;
  }

  // Height of the walkable surface at grid point (gx, gy).
  floorZ(world, gx, gy) {
    const iso = this.model(world);
    const fl = world.mapDef.iso && world.mapDef.iso.floor;
    if (fl && this.sceneReady(world)) return fl(Math.floor(gx), Math.floor(gy), world.api) ?? 0;
    const c = iso.at(Math.floor(gx), Math.floor(gy));
    if (!c) return 0;
    return c.kind === 'block' ? c.z + c.h : c.z; // (a door's floor is its z)
  }

  // Top of a cell (floor height, or a block's top).
  top(c) {
    if (!c) return null;
    if (c.kind === 'void') return null;
    return c.kind === 'block' || c.kind === 'door' ? c.z + c.h : c.z;
  }

  // Screen (map space) point for a world-pixel position.
  worldToMap(world, wx, wy) {
    const gx = wx / TILE;
    const gy = wy / TILE;
    return proj(gx, gy, this.floorZ(world, gx, gy), this.ox);
  }

  bounds(world) {
    const iso = this.model(world);
    const b = { x0: 0, x1: (iso.w + iso.h) * HW, y0: -iso.maxZ - 16, y1: (iso.w + iso.h) * HH + 16 };
    // A hand-built scene: as high and as low as the map's own floors reach
    // (a hill's top at z 1120, a stair going down below the map's last row),
    // with room above the highest for what stands on it. Scenery beyond the
    // map (filler roofs, the backdrop) never widens it. iso.bounds overrides
    // any of { x0, x1, y0, y1 } (map screen px, as proj() gives), or is
    // (g, computed) => bounds.
    const scene = this.sceneFor(world);
    if (scene) {
      if (this.sceneCache.bounds) return this.sceneCache.bounds;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let y = 0; y < world.map.h; y++) {
        for (let x = 0; x < world.map.w; x++) {
          const z = this.floorZ(world, x + 0.5, y + 0.5);
          y0 = Math.min(y0, proj(x, y, z, this.ox).y);
          y1 = Math.max(y1, proj(x + 1, y + 1, z, this.ox).y);
        }
      }
      if (y0 < Infinity) {
        b.y0 = Math.min(b.y0, y0 - BOUNDS_ABOVE);
        b.y1 = Math.max(b.y1, y1 + BOUNDS_BELOW);
      }
      let o = world.mapDef.iso.bounds;
      if (typeof o === 'function') o = safeCall(o, world.api, { ...b });
      if (o) Object.assign(b, o);
      this.sceneCache.bounds = b;
    }
    return b;
  }

  // Tile images for a cell, by layer (current animation frames).
  images(world, x, y, ms) {
    const m = world.map;
    const g = m.tile('ground', x, y);
    const d = m.tile('detail', x, y);
    const o = m.tile('overhead', x, y);
    return { g: g && g.image(x, y, ms), d: d && d.image(x, y, ms), o: o && o.image(x, y, ms) };
  }

  ref(world, value, x, y, ms) {
    if (value == null) return null;
    const t = world.map.tileset.resolve(value);
    return t ? t.image(x, y, ms) : null;
  }

  draw(ctx, world) {
    this.frameStart = performance.now();
    const iso = this.model(world);
    const ms = (world.tick * 1000) / 60;
    const [sx, sy] = world.effects.shakeOffset();
    const cx = world.cam.x - Math.round(sx * 2.5);
    const cy = world.cam.y - Math.round(sy * 2.5);
    this.cx = cx;
    this.cy = cy;
    // The void: black, or the map's background color. (The no-black check
    // sets voidColor to tell what nothing covers.)
    // It goes under everything at the end: until then the frame is clear, so
    // a faded wall can tell where nothing is behind it.
    const bg = this.voidColor || (world.mapDef.background ? colorOf(world.mapDef.background) : '#000000');
    ctx.clearRect(0, 0, ISO_W, ISO_H);

    // What to draw: cells, entities, slabs, each with a depth key.
    const ox = this.ox;
    const cmp = (a, b) => a.key - b.key || a.order - b.order || this.screenY(world, a) - this.screenY(world, b);
    // Cull to cells whose diamond could reach the screen.
    const scene = this.sceneFor(world);
    let sceneItems = [];
    if (scene) {
      // Floors and decals on them (layer < 0.1) go down before anything
      // stands on them, as a static layer (see StaticLayer).
      // The backdrop goes in the same tiles, under the floors: one copy for
      // both (it's under everything the scene stands, and characters, anyway).
      const back = this.backdropList(world);
      if (!this.floorCache || this.floorCache.scene !== scene || this.floorCache.back !== back) {
        const fkey = (d) => d.layer * 1e5 + d.x0 + d.fw - 1 + d.y0 + d.fd - 1;
        const floors = scene.filter((d) => d.layer < 0.1).sort((a, b) => fkey(a) - fkey(b) || a.y - b.y);
        this.floorCache = { scene, back, layer: new StaticLayer(this, [...(back || []), ...floors], { bleed: true, unpickable: new Set(back || []) }) };
      }
      // The rest of the scene, sorted once per scene; each frame takes the
      // pieces whose art (or cast shadow) reaches the screen.
      if (!this.itemCache || this.itemCache.scene !== scene) {
        this.itemCache = {
          scene,
          list: this.sceneItems(scene).sort(cmp),
          boxes: null,
          cells: iso.cells.filter((c) => this.netCells?.has(`${c.x},${c.y}`)),
          props: iso.props.filter((p) => p.cells.some((c) => this.netCells?.has(`${c.x},${c.y}`))),
        };
        this.itemCache.standing = new StaticLayer(this, this.itemCache.list);
      }
      const ic = this.itemCache;
      if (!ic.boxes) ic.boxes = this.itemBoxes(ic.list);
      if (!ic.boxes) sceneItems = ic.list;
      else {
        const x0 = cx - 8;
        const x1 = cx + ISO_W + 8;
        const y0 = cy - 8;
        const y1 = cy + ISO_H + 8;
        for (let i = 0; i < ic.list.length; i++) {
          const b = ic.boxes[i];
          if (!b || (b[2] >= x0 && b[0] <= x1 && b[3] >= y0 && b[1] <= y1)) sceneItems.push(ic.list[i]);
        }
      }
    }
    const items = [];
    for (const c of scene ? this.itemCache.cells : iso.cells) {
      const T = this.top(c);
      if (T == null) continue;
      const p = proj(c.x, c.y, T, ox);
      if (p.x + HW < cx - TW || p.x - HW > cx + ISO_W + TW) continue;
      if (p.y > cy + ISO_H + 200 || p.y + TH + 400 < cy) continue;
      items.push({ type: 'cell', key: c.x + c.y, order: 0, c, T });
      if (c.over && c.kind !== 'block') items.push({ type: 'slab', key: c.x + c.y, order: 2, c });
    }
    for (const pr of scene ? this.itemCache.props : iso.props) items.push({ type: 'prop', key: pr.x1 + pr.y1, order: 1, pr });
    const p = world.player;
    for (const e of world.entities) {
      if (!e.visible) continue;
      const k1 = e.x + e.w - 1 + e.y + e.h - 1;
      const k0 = e.fromX + e.w - 1 + e.fromY + e.h - 1;
      items.push({ type: 'ent', key: Math.max(k0, k1), order: e.layer === 'ground' ? -0.5 : 1.5, e });
    }
    for (const fx of world.ambient.effects) {
      items.push({ type: 'fx', key: Math.floor(fx.x / TILE) + Math.floor(fx.y / TILE), order: fx.layer === 'ground' ? -0.4 : 1.5, fx });
    }
    items.sort(cmp);
    // The scene's pieces first on ties, as one stable sort of them all would put them.
    const merged = [];
    let i = 0;
    let j = 0;
    while (i < sceneItems.length || j < items.length) {
      if (j >= items.length || (i < sceneItems.length && cmp(sceneItems[i], items[j]) <= 0)) merged.push(sceneItems[i++]);
      else merged.push(items[j++]);
    }
    items.length = 0;
    items.push(...merged);
    this.drawItems(ctx, world, items, scene, ms, bg);
  }

  // A scene's standing pieces (layer 0.1 and up) as items with depth keys.
  sceneItems(scene) {
    const items = [];
    {
      for (const d of scene) {
        const k = d.x0 + d.fw - 1 + d.y0 + d.fd - 1;
        if (d.layer < 0.1) continue;
        // Pieces up to two tiles long sort whole by their front corner (a pent
        // roof's eave then stays over the wall beside it).
        if (Math.max(d.fw, d.fd) < 3) { items.push({ type: 'd', key: k, order: d.layer, d }); continue; }
        // A long piece (three tiles or more) is drawn in 32 px screen columns, one per
        // diagonal of its footprint, each sorted by its own front tile, so a
        // long back line or a tower sorts right against people beside it.
        const ac = d.x - d.y; // the anchor's column (x - y), in tiles
        const c0 = d.x0 - (d.y0 + d.fd - 1);
        const c1 = d.x0 + d.fw - 1 - d.y0;
        // The front tile of diagonal c (the largest x + y on it).
        const front = (c) => {
          let key = -Infinity;
          for (let y = d.y0; y < d.y0 + d.fd; y++) {
            const x = c + y;
            if (x >= d.x0 && x < d.x0 + d.fw) key = Math.max(key, x + y);
          }
          return key;
        };
        // Strips run from one diagonal's center to the next, the span of a
        // tile's south or east wall face, and sort with the nearer of the two
        // (so a hipped roof's eave stays over the wall faces under it).
        for (let c = c0 - 1; c <= c1; c++) {
          const key = Math.max(c >= c0 ? front(c) : -Infinity, c + 1 <= c1 ? front(c + 1) : -Infinity);
          const left = c < c0 ? -1e4 : (c - ac) * HW;
          const right = c + 1 > c1 ? 1e4 : (c + 1 - ac) * HW;
          items.push({ type: 'd', key, order: d.layer, d, strip: [left, right] });
        }
      }
    }
    return items;
  }

  // Each item's reach in map px [x0, y0, x1, y1] (its frame and cast shadow;
  // an animation's first frame, with room to spare), or null until the art
  // has loaded.
  itemBoxes(list) {
    const ox = this.ox;
    const boxes = [];
    for (const it of list) {
      const d = it.d;
      const sheet = isoSheet(d.s);
      if (!sheet || !sheet.ready) return null;
      const a = sheet.m.anims && sheet.m.anims[d.f];
      const f = sheet.frame(a ? a.frames[0] : d.f);
      if (!f) { boxes.push(null); continue; }
      const q = proj(d.x, d.y, d.z, ox);
      const pad = a ? 32 : 0;
      let b = [q.x - f.ax - pad, q.y - f.ay - pad, q.x - f.ax + f.img.width + pad, q.y - f.ay + f.img.height + pad];
      const sh = sheet.frame(`${f.name}.shadow`);
      if (sh) b = [Math.min(b[0], q.x - sh.ax), Math.min(b[1], q.y - sh.ay), Math.max(b[2], q.x - sh.ax + sh.img.width), Math.max(b[3], q.y - sh.ay + sh.img.height)];
      boxes.push(b);
    }
    return boxes;
  }

  drawItems(ctx, world, items, scene, ms, bg) {
    const p = world.player;
    // The scene's standing pieces come from their static layer, except where
    // something moves or fades in front of or behind them (see below). Not
    // while the converter draws some of the map (a later act's change) or
    // the art is loading.
    const standing = scene && this.itemCache.standing;
    const cached = !!standing && standing.ready() && !items.some((it) => it.type === 'cell' || it.type === 'slab' || it.type === 'prop');
    if (cached) standing.place(ms);
    // Cut-away: blocks and slabs in front of Cheryl that cover her are drawn
    // low (or not at all), as the era's games did with walls.
    const pr = this.entityRect(world, p);
    const pk = Math.max(p.x + p.y, p.fromX + p.fromY);
    const pz = this.floorZ(world, p.px / TILE + 0.5, p.py / TILE + 0.5);
    const cut = new Set();
    if (pr && p.visible) {
      // The area around her, so the floor she'd walk or click on next shows too.
      const zone = { x: pr.x - CUT_X, y: pr.y - CUT_Y, w: pr.w + 2 * CUT_X, h: pr.h + 2 * CUT_Y };
      const near = { x: pr.x - 24, y: pr.y - 16, w: pr.w + 48, h: pr.h + 32 }; // a hand-built scene's walls: just around her
      for (const it of items) {
        if (it.type === 'd') {
          // A wall or roof (layer < 1) in front of her, near her, fades
          // while she's behind it. In front means its whole footprint is at
          // or past hers on both axes (side by side, or behind, it isn't).
          // Props don't fade: she shows through them instead (drawGhost).
          const d = it.d;
          if (d.layer < 0.1 || d.layer >= 1 || !d.rect || d.fade === false) continue;
          if (!(d.x0 >= p.x && d.y0 >= p.y) || (d.x0 === p.x && d.y0 === p.y && d.fw === 1 && d.fd === 1)) continue;
          if (d.topZ != null && d.topZ <= pz + 48) continue; // too low to hide her (a floor, a low wall)
          if (overlap(d.rect, near)) cut.add(it);
          continue;
        }
        if (it.type !== 'cell' && it.type !== 'slab') continue;
        if (it.key <= pk) continue;
        const r = this.cellRect(it);
        if (r && overlap(r, zone)) cut.add(it);
      }
    }

    // Her outline shows through things that cover her body, not just her
    // feet (a parapet in front of her hides her feet, as it should).
    const body = pr && { x: pr.x, y: pr.y, w: pr.w, h: Math.round(pr.h * 0.6) };
    this.hits = [];
    const drawnThings = []; // interactable entities drawn so far
    const ghosts = new Set(); // ...and the ones something in front hides
    const covering = new Map(); // entity -> what's drawn over it
    let hidden = false;
    let drawnPlayer = false;
    // The floors (bleeding a pixel up and down under everything, so the soft
    // edges where two floor tiles meet don't let the void show through as a
    // seam), then every cast shadow, before anything stands on them, so no
    // floor tile paints over one.
    if (scene) {
      this.floorCache.layer.draw(ctx, ms);
      this.drawShadows(ctx, world, items, ms, cut);
    }
    // Live areas: round every character and effect, and every faded piece.
    // Elsewhere the standing pieces are copied from their layer; inside,
    // everything is drawn as it always was, piece by piece in order.
    let live = null;
    if (cached) {
      standing.hits(cut);
      const rects = [];
      for (const it of items) {
        if (it.type === 'ent') rects.push(this.entityPlace(world, it.e));
        else if (it.type === 'fx') rects.push(this.fxPlace(world, it.fx));
        else if (cut.has(it) && it.d.rect) rects.push(stripRect(it.d.rect, it.strip));
      }
      live = disjointRects(rects, 2);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, ISO_W, ISO_H);
      for (const r of live) ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip('evenodd');
      standing.blit(ctx, ms);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      for (const r of live) ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();
    }
    const inLive = (r) => {
      for (const l of live) if (overlap(r, l)) return true;
      return false;
    };
    for (const it of items) {
      if (it.type === 'd') {
        if (!cached) this.drawDrawable(ctx, it.d, ms, cut.has(it), it.strip);
        else if (it.d.rect && inLive(stripRect(it.d.rect, it.strip))) {
          const rect = it.d.rect;
          this.drawDrawable(ctx, it.d, ms, cut.has(it), it.strip, false);
          if (!it.d.rect) it.d.rect = rect; // (placed by the layer)
        }
        // Something to click (the movers' crowbar) behind this piece: note
        // what covers it (whether it shows through is decided below).
        if (it.d.layer >= 0.1 && it.d.rect) {
          for (const e of drawnThings) {
            if (!(it.d.x0 + it.d.fw - 1 >= e.x && it.d.y0 + it.d.fd - 1 >= e.y)) continue;
            const clip = stripRect(it.d.rect, it.strip);
            if (!overlap(clip, e.isoRect)) continue;
            if (!covering.has(e)) covering.set(e, []);
            covering.get(e).push({ clip, r: it.d.rect });
          }
        }
        // A prop drawn over her: her outline shows through it.
        if (drawnPlayer && body && it.d.layer >= 1 && it.d.rect && overlap(stripRect(it.d.rect, it.strip), body)) hidden = true;
      }
      else if (it.type === 'cell') this.drawCell(ctx, world, it, ms, cut.has(it));
      else if (it.type === 'slab') { if (!cut.has(it)) this.drawSlab(ctx, world, it.c, ms); }
      else if (it.type === 'fx') this.drawFx(ctx, world, it.fx);
      else if (it.type === 'prop') {
        this.drawProp(ctx, world, it.pr, ms);
        if (drawnPlayer && body && it.pr.rect && overlap(it.pr.rect, body)) hidden = true;
      }
      else {
        this.drawEntity(ctx, world, it.e, ms);
        if (it.e === p) drawnPlayer = true;
        else if (it.e.isoRect && isInteractable(it.e)) drawnThings.push(it.e);
        else if (drawnPlayer && body && it.e.isoRect && overlap(it.e.isoRect, body)) hidden = true;
      }
    }
    if (cached) ctx.restore();
    // In front of everything: the map's front layer (iso.front), the town
    // beside and below a map's south and east edges. Who it covers shows
    // through it, as behind a prop.
    const front = this.frontLayer(world);
    if (front) {
      front.draw(ctx, ms);
      if (body && front.covers(body, ms)) hidden = true;
      for (const e of drawnThings) {
        if (!front.covers(e.isoRect, ms)) continue;
        if (!covering.has(e)) covering.set(e, []);
        covering.get(e).push({ front });
      }
    }
    // Something to click shows through what covers it when it's mostly
    // hidden: under a third of its pixels still in view. (Partly covered, a
    // canopy over a stallholder's head, it draws as it is.)
    for (const [e, cs] of covering) if (this.visibleShare(e.isoRect, cs, ms) < 1 / 3) ghosts.add(e);
    this.drawMarker(ctx, world);
    // Anything else in front of her (another character): her outline shows through.
    if (hidden && pr) this.drawGhost(ctx, p);
    for (const e of ghosts) this.drawGhost(ctx, e);
    // Under everything (so a faded wall in front of them is solid there, like
    // over the void): the backdrop, far scenery, and sky, then the void.
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    const sky = this.drawUnder(ctx, world, ms);
    if (!sky) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, ISO_W, ISO_H);
    }
    ctx.restore();
    // Draw ahead what the next frames will need, in a little of this one's time.
    const deadline = Math.max(this.frameStart + PREFETCH_UNTIL_MS, performance.now() + PREFETCH_MIN_MS);
    if (scene) this.floorCache.layer.prefetch(ms, deadline);
    if (!scene && this.backdropCache && this.backdropCache.iso === world.mapDef.iso) this.backdropCache.layer.prefetch(ms, deadline);
    if (front) front.prefetch(ms, deadline);
  }

  // The map's backdrop pieces (iso.backdrop), sorted back to front, for its
  // flags (cached); null if it has none.
  backdropList(world) {
    const iso = world.mapDef.iso;
    if (!iso || !iso.backdrop) return null;
    const key = JSON.stringify(world.state.flags);
    if (!this.backdropCache || this.backdropCache.iso !== iso || this.backdropCache.key !== key) {
      const list = (safeCall(iso.backdrop, world.api, sceneKit()) || []).map((d) => {
        const fw = d.fw || 1;
        const fd = d.fd || 1;
        return { ...d, fw, fd, x0: Math.round(d.x - fw / 2), y0: Math.round(d.y - fd / 2), z: d.z || 0, layer: d.layer ?? 1 };
      });
      list.sort((a, b) => a.x0 + a.fw + a.y0 + a.fd - (b.x0 + b.fw + b.y0 + b.fd) || a.layer - b.layer);
      this.backdropCache = { iso, key, list, layer: new StaticLayer(this, list, { pickable: false }) };
    }
    return this.backdropCache.list;
  }

  // The map's front layer (iso.front: (g, kit) => drawables, placed like a
  // backdrop's): drawn after the scene, sorted among themselves, cached, no
  // clicks, no say in the camera's bounds. Null if the map has none.
  frontLayer(world) {
    const iso = world.mapDef.iso;
    if (!iso || !iso.front) return null;
    const key = JSON.stringify(world.state.flags);
    if (!this.frontCache || this.frontCache.iso !== iso || this.frontCache.key !== key) {
      const list = (safeCall(iso.front, world.api, sceneKit()) || []).map((d) => {
        const fw = d.fw || 1;
        const fd = d.fd || 1;
        return { ...d, fw, fd, x0: Math.round(d.x - fw / 2), y0: Math.round(d.y - fd / 2), z: d.z || 0, layer: d.layer ?? 1 };
      });
      list.sort((a, b) => a.x0 + a.fw + a.y0 + a.fd - (b.x0 + b.fw + b.y0 + b.fd) || a.layer - b.layer || a.y - b.y);
      this.frontCache = { iso, key, list, layer: new StaticLayer(this, list, { pickable: false }) };
    }
    return this.frontCache.layer;
  }

  // Behind everything: the map's sky (iso.sky: a color, or [top, bottom]
  // colors down the screen), far scenery (iso.far), and its backdrop
  // (iso.backdrop: (g, kit) => drawables, like a scene's, often beyond the
  // map's edges: the town below, the open sea). Backdrop pieces don't take
  // clicks or move the camera's bounds. Drawn under what's on ctx
  // (destination-over), front to back. Returns whether a sky covered it all.
  drawUnder(ctx, world, ms) {
    const iso = world.mapDef.iso;
    if (!iso) return false;
    // (With a scene, the backdrop is in the floors' tiles.)
    if (iso.backdrop && !this.sceneFor(world)) {
      this.backdropList(world);
      this.backdropCache.layer.draw(ctx, ms);
    }
    // Far scenery (a skyline, a headland): frames placed on the screen,
    // { s, f, x, y, parallax }. (x, y) is where the frame's anchor sits on
    // screen; parallax 0 keeps it fixed to the camera, 1 moves it with the
    // map, in between drifts slowly as the camera pans (from where the
    // camera's x and y are 0).
    let far = iso.far;
    if (typeof far === 'function') far = safeCall(far, world.api);
    for (const d of [...(far || [])].reverse()) {
      const sheet = isoSheet(d.s);
      const f = sheet && sheet.ready && (sheet.m.anims && sheet.m.anims[d.f] ? sheet.frameAt(d.f, ms) : sheet.frame(d.f));
      if (!f) continue;
      const k = d.parallax ?? 0;
      drawAnchored(ctx, f, Math.round((d.x ?? ISO_W / 2) - this.cx * k), Math.round((d.y ?? ISO_H / 2) - this.cy * k));
    }
    let sky = iso.sky;
    if (typeof sky === 'function') sky = safeCall(sky, world.api);
    if (sky && !Array.isArray(sky) && typeof sky === 'object') sky = [sky.top, sky.bottom].filter(Boolean);
    if (sky && this.skyColor) sky = this.skyColor; // (the survey finding where the sky shows)
    if (!sky) return false;
    if (Array.isArray(sky)) {
      const gr = ctx.createLinearGradient(0, 0, 0, ISO_H);
      sky.forEach((c, i) => gr.addColorStop(sky.length > 1 ? i / (sky.length - 1) : 0, colorOf(c)));
      ctx.fillStyle = gr;
    } else ctx.fillStyle = colorOf(sky);
    ctx.fillRect(0, 0, ISO_W, ISO_H);
    // (A sky with a see-through color still lets the void show.)
    return !(typeof sky === 'string' && /^#[0-9a-f]{8}$|rgba|transparent/i.test(colorOf(sky)));
  }

  screenY(world, it) {
    if (it.type === 'ent') return it.e.py;
    if (it.type === 'fx') return it.fx.y;
    if (it.type === 'prop') return it.pr.y1 * TILE;
    if (it.type === 'd') return it.d.y * TILE;
    return it.c.y * TILE;
  }

  cellRect(it) {
    const c = it.c;
    if (it.type === 'slab') {
      const q = proj(c.x, c.y, c.z + SLAB_Z, this.ox);
      return { x: q.x - HW - this.cx, y: q.y - this.cy, w: TW, h: TH };
    }
    if ((c.kind !== 'block' && c.kind !== 'door') || c.h < 20) return null;
    const q = proj(c.x, c.y, c.z + c.h, this.ox);
    return { x: q.x - HW - this.cx, y: q.y - this.cy, w: TW, h: TH + c.h };
  }

  // Screen rect where an entity is drawn (from the last frame), or a guess.
  entityRect(world, e) {
    return e.isoRect || null;
  }

  drawCell(ctx, world, it, ms, cutAway) {
    const { c } = it;
    let T = it.T;
    const { x, y } = c;
    const iso = this.iso;
    const im = this.images(world, x, y, ms);
    const o = c.override || {};
    let topImg = 'top' in o ? this.ref(world, o.top, x, y, ms) : composite(c.prop ? [im.g] : [im.g, im.d]);
    let faceImgs = null;
    const wall = (k) => k === 'block' || k === 'door';
    if (wall(c.kind)) {
      // The wall face shows the block's SNES face rows (the bottom of its
      // run in this column), the top shows the roof (the run's top) or the
      // raised floor it holds up.
      const run = [];
      let yy = y;
      while (iso.at(x, yy) && wall(iso.at(x, yy).kind) && !iso.at(x, yy).low) run.push(yy++);
      let y0 = y;
      while (iso.at(x, y0 - 1) && wall(iso.at(x, y0 - 1).kind) && !iso.at(x, y0 - 1).low) y0--;
      const all = [];
      for (let k = y0; k < yy; k++) all.push(k);
      const rows = Math.max(1, Math.min(all.length, Math.round(c.h / 32) || 1));
      const faceRows = all.slice(-rows);
      faceImgs = faceRows.map((k) => {
        const i = this.images(world, x, k, ms);
        return composite([i.g, i.d]);
      }).filter(Boolean);
      if ('south' in o) faceImgs = [this.ref(world, o.south, x, y, ms)].filter(Boolean);
      if (!('top' in o) && faceRows.includes(y)) {
        const north = iso.at(x, y0 - 1);
        const above = all.length > rows ? this.images(world, x, all[all.length - rows - 1], ms) : null;
        if (above) topImg = composite([above.g, above.d]);
        else if (north && north.kind !== 'void' && north.kind !== 'block') {
          const n = this.images(world, x, y0 - 1, ms);
          topImg = composite([n.g]);
        }
      }
    }
    // Cut away: a wall in front of Cheryl drawn as a low stub. Walls along
    // the map's front edges (nothing beyond them to the south or east) are
    // always low, so they don't hide the room.
    if (cutAway && wall(c.kind)) T = c.z + Math.min(c.h, 10);
    else if (wall(c.kind) && c.front) T = c.z + Math.min(c.h, 16);
    const ox = this.ox;
    const cx = this.cx;
    const cy = this.cy;
    const q = proj(x, y, T, ox); // top corner of the top diamond
    // Faces down to the neighbors' tops (south: lower-left, east: lower-right).
    const south = this.top(iso.at(x, y + 1));
    const east = this.top(iso.at(x + 1, y));
    const sh = T - (south == null ? Math.min(0, c.z) : Math.min(south, T));
    const eh = T - (east == null ? Math.min(0, c.z) : Math.min(east, T));
    const sideImgs = faceImgs && faceImgs.length ? faceImgs : topImg ? [topImg] : null;
    if (sh > 0) {
      const img = sideImgs ? face(sideImgs, Math.round(sh), 'south') : plainFace('#403850', Math.round(sh), 'south');
      ctx.drawImage(img, q.x - HW - cx, q.y + HH - cy);
    }
    if (eh > 0) {
      const img = sideImgs ? face(sideImgs, Math.round(eh), 'east') : plainFace('#403850', Math.round(eh), 'east');
      ctx.drawImage(img, q.x - cx, q.y + HH - cy);
    }
    if (cutAway && wall(c.kind)) {
      // A cut-away wall's stub shows its own top, dimmed.
      ctx.drawImage(topImg ? diamond(topImg, 0.55) : plainTop(), q.x - HW - cx, q.y - cy);
    } else if (topImg) {
      ctx.drawImage(diamond(topImg), q.x - HW - cx, q.y - cy);
    }
    this.hits.push({ type: 'cell', c, T, sh, eh });
  }

  // ---- Hand-described maps (map.iso.scene) ----

  // Are the scene's art sheets loaded? (Until then, the converter's draft.)
  sceneReady(world) {
    const def = world.mapDef.iso;
    if (!def || !def.scene) return false;
    if (this.sceneSheetsFor !== def) {
      this.sceneSheetsFor = def;
      this.sceneSheets = null;
    }
    if (!this.sceneSheets) {
      const names = new Set(safeCall(def.scene, world.api).map((d) => d.s));
      this.sceneSheets = [...names].map((n) => isoSheet(n)).filter(Boolean);
    }
    return this.sceneSheets.every((s) => s.ready);
  }

  // The scene's drawables for the current flags (cached until a flag changes).
  sceneFor(world) {
    if (!this.sceneReady(world)) {
      this.hidden = new Set();
      return null;
    }
    // Scenes follow the flags (and the player's pose: Cheryl seated on the tub).
    // ...and the map's run-time tile changes (g.setTile).
    const key = JSON.stringify(world.state.flags) + (world.player.pose || '') + (world.map.version || 0);
    if (this.sceneCache && this.sceneCache.def === world.mapDef.iso && this.sceneCache.key === key) return this.sceneCache.list;
    const iso = world.mapDef.iso;
    const norm = (d) => {
      const fw = d.fw || 1;
      const fd = d.fd || 1;
      return { ...d, fw, fd, x0: Math.round(d.x - fw / 2), y0: Math.round(d.y - fd / 2), z: d.z || 0, layer: d.layer ?? 1 };
    };
    let list = safeCall(iso.scene, world.api) || [];
    // Later acts extend an earlier act's scene for the maps they change:
    // iso.extend: [(g, drawables, kit) => drawables].
    for (const fn of iso.extend || []) list = safeCall(fn, world.api, list, sceneKit()) || list;
    list = list.map(norm);
    // The safety net: cells whose tiles differ from what the scene was built
    // for (a later act's patch, variant, or overlay) drop the scene's pieces
    // and show the converter's version instead.
    this.netCells = this.changedCells(world);
    if (this.netCells.size) list = list.filter((d) => !footprint(d).some((k) => this.netCells.has(k)));
    this.sceneCache = { def: world.mapDef.iso, key, list };
    // Entities the scene draws itself (their own sprites are hidden).
    let hide = world.mapDef.iso.hide || [];
    if (typeof hide === 'function') hide = safeCall(hide, world.api) || [];
    this.hidden = new Set(hide);
    return list;
  }

  // Cells whose tiles differ from the map as its scene knows it: the map
  // rebuilt with only the flags the scene follows (iso.follows: names, or
  // prefixes ending in '*'). Without `follows`, nothing is checked.
  changedCells(world) {
    const out = new Set();
    const follows = world.mapDef.iso.follows;
    if (!follows) return out;
    const keep = (name) => follows.some((f) => (f.endsWith('*') ? name.startsWith(f.slice(0, -1)) : name === f));
    const all = world.state.flags;
    const saved = { variant: world.variant, map: world.map, patched: world.patched };
    let base;
    try {
      world.state.flags = Object.fromEntries(Object.entries(all).filter(([k]) => keep(k)));
      world.variant = world.pickVariant(world.mapDef);
      world.map = new TileMap(world.layerDef());
      world.patched = [];
      const fn = world.mapDef.patches;
      for (const [layer, x0, y0, value, w = 1, h = 1] of (fn && safeCall(fn, world.api)) || []) {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) world.map.setTile(layer, x, y, value);
      }
      base = world.map;
    } finally {
      world.state.flags = all;
      Object.assign(world, saved);
    }
    const now = world.map;
    const name = (m, l, x, y) => { const t = m.tile(l, x, y); return t ? t.name : ''; };
    for (let y = 0; y < now.h; y++) {
      for (let x = 0; x < now.w; x++) {
        const same = ['ground', 'detail', 'overhead'].every((l) => name(base, l, x, y) === name(now, l, x, y)) && base.solid(x, y) === now.solid(x, y);
        if (!same) out.add(`${x},${y}`);
      }
    }
    return out;
  }

  // One drawable: its frame (or animation) with its anchor on the
  // footprint's center at its base height, its cast shadow first.
  drawDrawable(ctx, d, ms, faded, strip = null, pickable = true) {
    const sheet = isoSheet(d.s);
    if (!sheet) return;
    const f = sheet.m.anims && sheet.m.anims[d.f] ? sheet.frameAt(d.f, ms) : sheet.frame(d.f);
    if (!f) {
      // (Until its sheet has loaded every frame is missing: only warn after.)
      if (sheet.ready && !warnedFrames.has(`${d.s}:${d.f}`)) { warnedFrames.add(`${d.s}:${d.f}`); console.warn(`[iso art] no frame ${d.s}:${d.f}`); }
      return;
    }
    const q = proj(d.x, d.y, d.z, this.ox);
    const x = q.x - this.cx;
    const y = q.y - this.cy;
    // Off screen: nothing to draw or click.
    const rx = Math.round(x - f.ax);
    const ry = Math.round(y - f.ay);
    if (rx > ISO_W || ry > ISO_H || rx + f.img.width < 0 || ry + f.img.height < 0) {
      d.rect = null;
      return;
    }
    const paint = () => {
      if (strip) {
        // One screen column of it: image x from the anchor's column.
        const sx0 = Math.max(0, Math.round(f.ax + strip[0]));
        const sx1 = Math.min(f.img.width, Math.round(f.ax + strip[1]));
        if (sx1 > sx0) ctx.drawImage(f.img, sx0, 0, sx1 - sx0, f.img.height, Math.round(x - f.ax) + sx0, Math.round(y - f.ay), sx1 - sx0, f.img.height);
      } else drawAnchored(ctx, f, x, y);
    };
    if (faded) {
      // See-through only over what's already drawn behind it (her, the
      // floor); where nothing is behind it, solid, so the fade never opens
      // onto the void. (The frame starts transparent; draw() puts the void
      // color under everything at the end.)
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.globalCompositeOperation = 'source-atop';
      paint();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-over';
      paint();
      ctx.restore();
    } else paint();
    d.topZ = d.z + (f.hpx || Math.max(0, f.ay - HH)); // how high it rises
    d.rect = { anchorX: f.ax, x: Math.round(x - f.ax), y: Math.round(y - f.ay), w: f.img.width, h: f.img.height, img: f.img, flip: false, scale: 1 };
    if (pickable && (!faded || d.layer < 0.1)) this.hits.push({ type: 'd', d, rect: d.rect, strip });
  }

  drawBleed(ctx, d, ms) {
    const sheet = isoSheet(d.s);
    const f = sheet && (sheet.m.anims && sheet.m.anims[d.f] ? sheet.frameAt(d.f, ms) : sheet.frame(d.f));
    if (!f) return;
    const q = proj(d.x, d.y, d.z, this.ox);
    const x = Math.round(q.x - this.cx - f.ax);
    const y = Math.round(q.y - this.cy - f.ay);
    if (x > ISO_W || y > ISO_H + 1 || x + f.img.width < 0 || y + f.img.height < -1) return;
    ctx.drawImage(f.img, x, y - 1);
    ctx.drawImage(f.img, x, y + 1);
  }

  // The shadow pass: drawables' and characters' cast shadows.
  drawShadows(ctx, world, items, ms, cut) {
    for (const it of items) {
      if (cut.has(it)) continue;
      if (it.type === 'd') {
        if (it.d.layer < 0.1) continue;
        if (it.strip && it.strip[0] > -1e4) continue; // a piece in columns: its shadow once, with its first
        const sheet = isoSheet(it.d.s);
        if (!sheet) continue;
        const f = sheet.m.anims && sheet.m.anims[it.d.f] ? sheet.frameAt(it.d.f, ms) : sheet.frame(it.d.f);
        const sh = f && sheet.frame(`${f.name}.shadow`);
        if (!sh) continue;
        const q = proj(it.d.x, it.d.y, it.d.z, this.ox);
        drawAnchored(ctx, sh, q.x - this.cx, q.y - this.cy);
      } else if (it.type === 'ent') {
        const e = it.e;
        if (!e.visible || e.def.shadow === false || e.def.iso === false || this.hidden.has(e.id)) continue;
        const f = isoFrameFor(e);
        if (!f || !f.shadow) continue;
        const b = this.entityBase(world, e);
        drawAnchored(ctx, f.shadow, b.x, b.y, f.flip);
      }
    }
  }

  // Where an entity's anchor (the footprint's center at its floor) is on screen.
  entityBase(world, e) {
    const gx = e.px / TILE + e.w / 2;
    const gy = e.py / TILE + e.h / 2;
    const zFrom = this.floorZ(world, e.fromX + e.w / 2, e.fromY + e.h / 2);
    const zTo = this.floorZ(world, e.x + e.w / 2, e.y + e.h / 2);
    const k = e.moving ? e.t / e.stepTicks : 1;
    const q = proj(gx, gy, Math.round(zFrom + (zTo - zFrom) * k), this.ox);
    return { x: q.x - this.cx, y: q.y - this.cy };
  }

  // The tile of a drawable's footprint a click at map-space point (mx, my)
  // means. A floor: the tile nearest the point. A standing piece (a house, a
  // shack): the tile whose south or east face is in front in the pointer's
  // screen column, so a door or sign painted high on a building's face
  // reaches the hotspot on its front tile.
  cellUnder(d, mx, my) {
    let best = null;
    if (d.layer >= 0.1 && d.fw * d.fd > 1) {
      const u = (mx - this.ox) / HW; // the screen column, in x − y
      const xE = d.x0 + d.fw - 1; // the east column
      const yF = d.y0 + d.fd - 1; // the front (south) row
      // The front row's south faces span x − y from x0 − yF − 1 to xE − yF;
      // the east column's east faces from there to xE − y0 + 1.
      if (u <= xE - yF) return { x: Math.min(xE, Math.max(d.x0, Math.floor(u + yF + 1))), y: yF };
      return { x: xE, y: Math.min(yF, Math.max(d.y0, Math.floor(xE - u + 1))) };
    }
    let bestD = Infinity;
    for (let y = d.y0; y < d.y0 + d.fd; y++) {
      for (let x = d.x0; x < d.x0 + d.fw; x++) {
        const q = proj(x + 0.5, y + 0.5, d.z, this.ox);
        const dist = Math.hypot((q.x - mx) / 2, q.y - my);
        if (dist < bestD) { bestD = dist; best = { x, y }; }
      }
    }
    return best;
  }

  // A prop: its SNES detail tiles put back together, upright, at 2×.
  drawProp(ctx, world, pr, ms) {
    const w = pr.x1 - pr.x0 + 1;
    const h = pr.y1 - pr.y0 + 1;
    const imgs = [];
    for (const c of pr.cells) imgs.push([c, this.images(world, c.x, c.y, ms).d]);
    const key = `prop${imgs.map(([, i]) => (i ? idOf(i) : 0)).join(',')}`;
    const img = cached(key, () => {
      const cv = canvas(w * TILE, h * TILE);
      const g = cv.getContext('2d', { willReadFrequently: true });
      for (const [c, i] of imgs) if (i) g.drawImage(i, (c.x - pr.x0) * TILE, (c.y - pr.y0) * TILE);
      return cv;
    });
    const base = proj((pr.x0 + pr.x1 + 1) / 2, pr.y1 + 0.5, pr.z, this.ox);
    const k = SPRITE_SCALE;
    const x = Math.round(base.x - (img.width * k) / 2 - this.cx);
    const y = Math.round(base.y + 6 - img.height * k - this.cy);
    ctx.drawImage(img, x, y, img.width * k, img.height * k);
    pr.rect = { x, y, w: img.width * k, h: img.height * k, img, flip: false, scale: k };
    this.hits.push({ type: 'prop', pr, rect: pr.rect });
  }

  drawSlab(ctx, world, c, ms) {
    const o = c.override || {};
    const img = 'over' in o ? this.ref(world, o.over, c.x, c.y, ms) : this.images(world, c.x, c.y, ms).o;
    if (!img) return;
    const q = proj(c.x, c.y, c.z + SLAB_Z, this.ox);
    ctx.drawImage(diamond(img), q.x - HW - this.cx, q.y - this.cy);
  }

  drawEntity(ctx, world, e, ms) {
    e.isoRect = null;
    const gx = e.px / TILE + e.w / 2;
    const gy = e.py / TILE + e.h / 2;
    // Height: interpolate between the tiles she's stepping from and to.
    const zFrom = this.floorZ(world, e.fromX + e.w / 2, e.fromY + e.h / 2);
    const zTo = this.floorZ(world, e.x + e.w / 2, e.y + e.h / 2);
    const k = e.moving ? e.t / e.stepTicks : 1;
    const z = Math.round(zFrom + (zTo - zFrom) * k);
    const base = proj(gx, gy, z, this.ox);
    const bx = base.x - this.cx;
    const by = base.y - this.cy;
    if (e.def.iso === false) return; // drawn by the map's scene instead (still there to click)
    let f = e.visible && !this.hidden.has(e.id) ? isoFrameFor(e) : null;
    let scale = 1;
    let drop = 0;
    if (f) {
      // Isometric art: its own cast shadow, under it (in a scene, the shadow pass drew it).
      if (f.shadow && e.def.shadow !== false && !this.sceneCache?.list) drawAnchored(ctx, f.shadow, bx, by, f.flip);
    } else {
      if (this.hidden.has(e.id)) return; // the map's scene draws it
      if (e.directional && e.def.shadow !== false) ctx.drawImage(shadow(), Math.round(bx - 14), Math.round(by - 6));
      const sf = e.art && e.currentFrame();
      if (!sf || !sf.img) return;
      f = { img: sf.img, flip: sf.flip, ax: sf.img.width / 2, ay: sf.img.height };
      scale = SPRITE_SCALE;
      // SNES sprites stand at the bottom of their tile: feet a little below its center.
      drop = e.directional ? 6 : (e.h * TH) / 4;
    }
    const w = f.img.width * scale;
    const h = f.img.height * scale;
    // A flipped frame mirrors its anchor too.
    const x = Math.round(bx - (f.flip ? f.img.width - f.ax : f.ax) * scale);
    const y = Math.round(by - f.ay * scale + drop);
    ctx.save();
    if (e.clipBelow) {
      ctx.beginPath();
      ctx.rect(0, 0, ISO_W, by + 4);
      ctx.clip();
    }
    if (f.flip) {
      ctx.scale(-1, 1);
      ctx.drawImage(f.img, -x - w, y, w, h);
    } else {
      ctx.drawImage(f.img, x, y, w, h);
    }
    ctx.restore();
    e.isoRect = { x, y, w, h, img: f.img, flip: f.flip, scale };
    this.hits.push({ type: 'ent', e, rect: e.isoRect });
  }

  // Where drawEntity will draw e this frame (its sprite, and the stand-in's
  // shadow), as a screen rect, or null if it draws nothing. Mirrors drawEntity.
  entityPlace(world, e) {
    if (e.def.iso === false || !e.visible) return null;
    const b = this.entityBase(world, e);
    let f = !this.hidden.has(e.id) ? isoFrameFor(e) : null;
    let scale = 1;
    let drop = 0;
    let r = null;
    if (!f) {
      if (this.hidden.has(e.id)) return null;
      if (e.directional && e.def.shadow !== false) r = { x: Math.round(b.x - 14), y: Math.round(b.y - 6), w: 28, h: 12 };
      const sf = e.art && e.currentFrame();
      if (!sf || !sf.img) return r;
      f = { img: sf.img, flip: sf.flip, ax: sf.img.width / 2, ay: sf.img.height };
      scale = SPRITE_SCALE;
      drop = e.directional ? 6 : (e.h * TH) / 4;
    } else if (f.shadow && e.def.shadow !== false && !this.sceneCache?.list) {
      r = { x: Math.round(b.x - f.shadow.ax), y: Math.round(b.y - f.shadow.ay), w: f.shadow.img.width, h: f.shadow.img.height };
    }
    const w = f.img.width * scale;
    const h = f.img.height * scale;
    const s = { x: Math.round(b.x - (f.flip ? f.img.width - f.ax : f.ax) * scale), y: Math.round(b.y - f.ay * scale + drop), w, h };
    return r ? unionRect(r, s) : s;
  }

  // Where drawFx will draw fx, as a screen rect, or null. Mirrors drawFx.
  fxPlace(world, fx) {
    const ms = fx.t * (1000 / 60);
    const q = this.worldToMap(world, fx.x + fx.offset[0], fx.y + fx.offset[1] + (fx.lift || 0) * TILE);
    const art = isoFrameForSheet(fx.art.sheet, fx.frame, ms);
    if (art) return { x: Math.round(q.x - this.cx - art.ax), y: Math.round(q.y - (fx.z || 0) - this.cy - art.ay), w: art.img.width, h: art.img.height };
    const img = fx.art.frameAt(fx.frame, ms);
    if (!img) return null;
    return { x: Math.round(q.x - img.width - this.cx), y: Math.round(q.y - img.height - this.cy), w: img.width * 2, h: img.height * 2 };
  }

  // The share of a drawn sprite's opaque pixels (sampled every 2 px) that no
  // covering piece hides: covers are [{ clip, r }] (a drawn piece's rect,
  // clipped to its column) or [{ front }] (the front layer).
  visibleShare(r, covers, ms) {
    let total = 0;
    let seen = 0;
    for (let py = r.y; py < r.y + r.h; py += 2) {
      for (let px = r.x; px < r.x + r.w; px += 2) {
        let ix = Math.floor((px - r.x) / r.scale);
        if (r.flip) ix = r.img.width - 1 - ix;
        if (!opaqueNear(r.img, ix, Math.floor((py - r.y) / r.scale), 0)) continue;
        total++;
        const hid = covers.some((c) => (c.front
          ? c.front.covers({ x: px, y: py, w: 1, h: 1 }, ms)
          : px >= c.clip.x && px < c.clip.x + c.clip.w && py >= c.clip.y && py < c.clip.y + c.clip.h && opaqueNear(c.r.img, Math.floor(px - c.r.x), Math.floor(py - c.r.y), 0)));
        if (!hid) seen++;
      }
    }
    return total ? seen / total : 1;
  }

  drawGhost(ctx, e) {
    const r = e.isoRect;
    if (!r) return;
    ctx.save();
    ctx.globalAlpha = 0.45;
    if (r.flip) {
      ctx.scale(-1, 1);
      ctx.drawImage(r.img, -r.x - r.w, r.y, r.w, r.h);
    } else ctx.drawImage(r.img, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  drawFx(ctx, world, fx) {
    const ms = fx.t * (1000 / 60);
    const q = this.worldToMap(world, fx.x + fx.offset[0], fx.y + fx.offset[1] + (fx.lift || 0) * TILE);
    // The art's version, standing at its point (raised by the effect's z, in px).
    const art = isoFrameForSheet(fx.art.sheet, fx.frame, ms);
    if (art) {
      drawAnchored(ctx, art, q.x - this.cx, q.y - (fx.z || 0) - this.cy);
      return;
    }
    const img = fx.art.frameAt(fx.frame, ms);
    if (!img) return;
    ctx.drawImage(img, Math.round(q.x - img.width - this.cx), Math.round(q.y - img.height - this.cy), img.width * 2, img.height * 2);
  }

  drawMarker(ctx, world) {
    const m = world.marker;
    if (!m) return;
    m.t++;
    if (m.t > 14 && !m.persist) return;
    const z = this.top(this.iso.at(m.x, m.y)) ?? 0;
    const c = proj(m.x + 0.5, m.y + 0.5, z, this.ox);
    const k = m.t < 8 ? 1 - m.t / 16 : 0.5 + 0.1 * Math.sin(m.t / 4);
    ctx.save();
    ctx.strokeStyle = '#f8d870';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const x = c.x - this.cx;
    const y = c.y - this.cy;
    ctx.moveTo(x, y - HH * k);
    ctx.lineTo(x + HW * k, y);
    ctx.lineTo(x, y + HH * k);
    ctx.lineTo(x - HW * k, y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // What's under a screen point: the front-most interactable entity, and the tile.
  pick(world, sx, sy) {
    const mx = sx + world.cam.x;
    const my = sy + world.cam.y;
    let tile = null;
    let entity = null;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (h.type === 'd') {
        if (tile || !hitRect(h.rect, sx, sy)) continue;
        // A piece that stands for an entity (pick: 'ferry'): clicks on it reach that entity.
        if (h.d.pick && !entity) {
          const pe = world.entity(h.d.pick);
          if (pe && pe.visible && isInteractable(pe)) entity = pe;
        }
        if (h.strip) {
          const local = sx - (h.rect.x + h.rect.anchorX); // from the anchor's column
          if (local < h.strip[0] || local >= h.strip[1]) continue;
        }
        tile = this.cellUnder(h.d, mx, my);
        continue;
      }
      if (h.type === 'prop') {
        if (tile || !hitRect(h.rect, sx, sy)) continue;
        // The prop's cell under the pointer's column (front row first).
        const col = Math.floor(((sx - h.rect.x) / h.rect.w) * (h.pr.x1 - h.pr.x0 + 1));
        const cands = h.pr.cells.filter((c) => c.x === h.pr.x0 + col);
        tile = (cands.length ? cands : h.pr.cells).reduce((a, b) => (b.y > a.y ? b : a));
        continue;
      }
      if (h.type === 'ent') {
        const e = h.e;
        if (entity || e.isPlayer || !isInteractable(e) || !world.entities.includes(e)) continue;
        if (hitRect(h.rect, sx, sy)) entity = e;
        continue;
      }
      if (tile) continue;
      const c = h.c;
      if (inDiamond(mx, my, c.x, c.y, h.T, this.ox) || inFace(mx, my, c, h, this.ox)) tile = c;
      if (tile && entity) break;
    }
    // A click that just misses a character's pixels (a running Kid) still
    // reaches the character before the tile behind them.
    if (!entity) {
      let best = null;
      let bestD = 10;
      for (const e of world.entities) {
        const r = e.isoRect;
        if (!r || e.isPlayer || !e.visible || !e.directional || !isInteractable(e)) continue;
        const dx = Math.max(r.x - sx, 0, sx - (r.x + r.w));
        const dy = Math.max(r.y - sy, 0, sy - (r.y + r.h));
        const d = Math.max(dx, dy);
        if (d < bestD) { bestD = d; best = e; }
      }
      if (best) entity = best;
    }
    if (!entity && tile) {
      const list = world.entities.filter((e) => !e.isPlayer && e.visible && isInteractable(e) && isoOccupies(world, e, tile.x, tile.y) && !e.moving);
      entity = world.pickEntity(list) || null;
    }
    return { entity, tx: tile ? tile.x : null, ty: tile ? tile.y : null };
  }
}

function plainTop() {
  return cached('plainTop', () => {
    const c = canvas(TW, TH);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#28203a';
    ctx.beginPath();
    ctx.moveTo(HW, 0); ctx.lineTo(TW, HH); ctx.lineTo(HW, TH); ctx.lineTo(0, HH);
    ctx.fill();
    return c;
  });
}

// A frame { img, ax, ay } with its anchor at (x, y), optionally mirrored.
function drawAnchored(ctx, f, x, y, flip = false) {
  const dx = Math.round(x - (flip ? f.img.width - f.ax : f.ax));
  const dy = Math.round(y - f.ay);
  if (!flip) { ctx.drawImage(f.img, dx, dy); return; }
  ctx.save();
  ctx.scale(-1, 1);
  ctx.drawImage(f.img, -dx - f.img.width, dy);
  ctx.restore();
}

// The tiles a drawable stands on, as 'x,y' keys.
function footprint(d) {
  const out = [];
  for (let y = d.y0; y < d.y0 + d.fd; y++) for (let x = d.x0; x < d.x0 + d.fw; x++) out.push(`${x},${y}`);
  return out;
}

// Helpers for building drawables (what iso.extend functions receive).
function sceneKit() {
  const add = (list, s, f, x, y, z = 0, fw = 1, fd = 1, layer = 1) => {
    const d = { s, f, x: x + fw / 2, y: y + fd / 2, z, fw, fd, layer };
    list.push(d);
    return d;
  };
  return {
    // A piece on tile (x, y)'s footprint (top-left tile, like the scenes' add()).
    add,
    // A wall column: face pieces [frame, heightPx] stacked from z0, then its top [frame, z].
    column(list, s, x, y, z0, sFaces = [], eFaces = [], top = null) {
      let z = z0;
      for (const [f, h] of sFaces) { add(list, s, f, x, y, z, 1, 1, 0.1); z += h; }
      z = z0;
      for (const [f, h] of eFaces) { add(list, s, f, x, y, z, 1, 1, 0.1); z += h; }
      if (top) add(list, s, top[0], x, y, top[1], 1, 1, 0.2);
    },
    // Remove the pieces standing on any of these tiles ([[x, y], ...]).
    clear(list, tiles) {
      const keys = new Set(tiles.map(([x, y]) => `${x},${y}`));
      return list.filter((d) => {
        const fw = d.fw || 1;
        const fd = d.fd || 1;
        const x0 = Math.round(d.x - fw / 2);
        const y0 = Math.round(d.y - fd / 2);
        for (let y = y0; y < y0 + fd; y++) for (let x = x0; x < x0 + fw; x++) if (keys.has(`${x},${y}`)) return false;
        return true;
      });
    },
  };
}

// The part of a drawable's rect in one of its screen columns.
function stripRect(r, strip) {
  if (!strip) return r;
  const ax = r.x + (r.anchorX || 0);
  const x0 = Math.max(r.x, ax + strip[0]);
  const x1 = Math.min(r.x + r.w, ax + strip[1]);
  return { x: x0, y: r.y, w: Math.max(0, x1 - x0), h: r.h };
}

// Does entity e take clicks on tile (x, y) in the isometric view? Its own
// tiles, unless the map's iso.footprints (or (g) => footprints) gives it
// others there: { id: { x, y, w, h } } (any of them; the rest are its own),
// for a hotspot whose art the scene draws somewhere else than the SNES map.
export function isoOccupies(world, e, x, y) {
  let fps = world.mapDef.iso && world.mapDef.iso.footprints;
  if (typeof fps === 'function') fps = safeCall(fps, world.api);
  const fp = fps && fps[e.id];
  if (!fp) return e.occupies(x, y);
  const x0 = fp.x ?? e.x;
  const y0 = fp.y ?? e.y;
  return x >= x0 && x < x0 + (fp.w ?? e.w) && y >= y0 && y < y0 + (fp.h ?? e.h);
}

function overlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function unionRect(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

// Rects grown by `m` px and merged until none overlap (so an even-odd clip of
// the screen with them cuts them all out).
function disjointRects(rects, m) {
  let out = rects.filter(Boolean).map((r) => ({ x: Math.floor(r.x - m), y: Math.floor(r.y - m), w: Math.ceil(r.w + 2 * m), h: Math.ceil(r.h + 2 * m) }));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        if (!overlap(out[i], out[j])) continue;
        out[i] = unionRect(out[i], out[j]);
        out.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return out;
}

function hitRect(r, x, y) {
  if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) return false;
  let ix = Math.floor((x - r.x) / r.scale);
  const iy = Math.floor((y - r.y) / r.scale);
  if (r.flip) ix = r.img.width - 1 - ix;
  return opaqueNear(r.img, ix, iy, 2);
}

const alphaCache = new WeakMap();
function opaqueNear(img, x, y, r) {
  let a = alphaCache.get(img);
  if (!a) {
    const ctx = img.getContext ? img.getContext('2d') : null;
    if (!ctx) return true;
    const data = ctx.getImageData(0, 0, img.width, img.height).data;
    a = new Uint8Array(img.width * img.height);
    for (let i = 0; i < a.length; i++) a[i] = data[i * 4 + 3] > 0 ? 1 : 0;
    alphaCache.set(img, a);
  }
  for (let yy = y - r; yy <= y + r; yy++) {
    for (let xx = x - r; xx <= x + r; xx++) {
      if (xx >= 0 && yy >= 0 && xx < img.width && yy < img.height && a[yy * img.width + xx]) return true;
    }
  }
  return false;
}

// Is (mx, my) on the south or east face drawn for a cell?
function inFace(mx, my, c, h, ox) {
  const q = proj(c.x, c.y, h.T, ox);
  // South face: x from q.x - HW to q.x; its top edge rises toward the left.
  if (h.sh > 0 && mx >= q.x - HW && mx < q.x) {
    const top = q.y + HH + (mx - (q.x - HW)) / 2;
    if (my >= top && my < top + h.sh) return true;
  }
  if (h.eh > 0 && mx >= q.x && mx < q.x + HW) {
    const top = q.y + TH - (mx - q.x) / 2;
    if (my >= top && my < top + h.eh) return true;
  }
  return false;
}

export { safeCall };
