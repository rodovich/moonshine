// The isometric view (?view=iso): 640×480, 2:1 dimetric, the same game.
// See view.js for the interface and README.md, "Isometric view".

import { TILE } from '../tilemap.js';
import { colorOf, loadSheet } from '../art.js';
import { safeCall } from '../world.js';
import { inRect } from '../ui.js';
import { ISO_W, ISO_H, HW, proj, unproj } from './project.js';
import { IsoRenderer, isoOccupies } from './render.js';
import { supportFailures, markFailures } from './support.js';
import { draftOverrides } from './convert.js';
import { bindSnesSheets, artLoading } from './sprites.js';
import { artSkin } from './artskin.js';
import { ISO_TINTS } from '../../../assets/iso/tints.js';
import { IsoTextBox, IsoInventory, IsoTitle, drawHud, drawBark, drawHint, drawCard, BAG_BTN, BANNER, setIsoSkin, standIn } from './ui.js';

// Arrow keys -> grid directions. The grid's axes run along the screen's
// diagonals; 'cw' (the default) turns each arrow 45° clockwise: Up walks
// up-right (the grid's up), Right down-right, Down down-left, Left up-left.
// 'ccw' turns them the other way (Up walks up-left). ?keys=ccw tries it.
const KEYMAPS = {
  cw: { up: 'up', right: 'right', down: 'down', left: 'left' },
  ccw: { up: 'left', left: 'down', down: 'right', right: 'up' },
};

export class IsoView {
  constructor() {
    this.kind = 'iso';
    this.display = { width: ISO_W, height: ISO_H, phonePanels: false };
    // Camera glides are in world pixels (16 per tile); a tile here is ~36 px along a diagonal.
    this.panScale = 2.25;
    this.renderer = new IsoRenderer();
    let keys = 'cw';
    try { keys = new URLSearchParams(location.search).get('keys') || 'cw'; } catch { /* ignore */ }
    this.keymap = KEYMAPS[keys] || KEYMAPS.cw;
    this.picCanvas = null;
    this.bagButton = BAG_BTN;
    // Lighting presets for the isometric art (game/assets/iso/tints.js), by
    // the same names as the SNES ones they replace.
    this.lighting = Object.fromEntries(Object.entries(ISO_TINTS).map(([k, t]) => [k, (Array.isArray(t) ? t : [t]).filter((p) => (p.amount ?? 1) > 0)]));
  }

  // The current map's converter draft as override rows (for the console).
  draft() {
    const w = window.moonshine.world;
    return draftOverrides(this.renderer.model(w));
  }

  // Called once the game exists: content says which art draws what.
  attach(game) {
    bindSnesSheets(game.content.iso?.sheets, game.content.iso?.aliases);
    setIsoSkin(artSkin(standIn));
  }

  // Is art still loading? (The test clock waits.)
  loading() {
    return artLoading();
  }

  makeTextBox() { return new IsoTextBox(); }
  makeInventory(items) { return new IsoInventory(items); }
  makeTitle(game, state) { return new IsoTitle(game, state); }

  drawScene(ctx, world) {
    if (world.picture) this.drawPicture(ctx, world);
    else {
      this.renderer.draw(ctx, world);
      if (world.effects.hasLight()) world.effects.applyLight(ctx, 1);
      this.drawDarkness(ctx, world);
      this.drawEmotes(ctx, world);
      world.effects.applyWorld(ctx);
    }
    if (!world.busy && !world.textbox.open && !world.inventory.open && !world.picture) drawHud(ctx, world);
    if (!world.picture) drawBark(ctx, world);
    drawHint(ctx, world);
    world.inventory.draw(ctx);
    world.textbox.draw(ctx, world.picture ? 0 : this.playerScreenY(world));
  }

  // Full-screen pictures are 256×224 scenes; shown at 2×, centered, until
  // the art task gives a picture its own 640×480 version (spec.iso: a
  // draw(ctx, ms) function or { sheet, frame } in the isometric art).
  drawPicture(ctx, world) {
    if (!this.picCanvas) {
      this.picCanvas = document.createElement('canvas');
      this.picCanvas.width = 256;
      this.picCanvas.height = 224;
    }
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, ISO_W, ISO_H);
    const pic = world.picture;
    if (pic.spec && typeof pic.spec.iso === 'function') {
      pic.spec.iso(ctx, pic.ms);
      world.effects.applyWorld(ctx);
      return;
    }
    const pc = this.picCanvas.getContext('2d');
    pc.imageSmoothingEnabled = false;
    world.drawPicture(pc);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.picCanvas, (ISO_W - 512) / 2, (ISO_H - 448) / 2, 512, 448);
  }

  drawCard(ctx, text) { drawCard(ctx, text); }

  clampCamera(world, cx, cy) {
    const r = this.renderer;
    r.model(world);
    const t = r.worldToMap(world, cx, cy);
    const b = r.bounds(world);
    const bw = b.x1 - b.x0;
    const bh = b.y1 - b.y0;
    // (Leaning the camera toward the map's middle hid things at the map's
    // edge, like the Crown's tower door; the void beyond an edge is for the
    // art to fill with scenery.)
    let x = Math.round(t.x - ISO_W / 2);
    let y = Math.round(t.y - ISO_H / 2);
    // Stop a little short of the map's bounding box (its corners are empty
    // triangles), but never so short that the target leaves the screen.
    const IX = 128;
    const IY = 72;
    if (bw <= ISO_W) x = Math.round(b.x0 - (ISO_W - bw) / 2);
    else {
      x = Math.max(b.x0 + Math.min(IX, (bw - ISO_W) / 2), Math.min(b.x1 - ISO_W - Math.min(IX, (bw - ISO_W) / 2), x));
      x = Math.min(Math.max(x, t.x - ISO_W + 160), t.x - 160); // well clear of the edges
    }
    if (bh <= ISO_H) y = Math.round(b.y0 - (ISO_H - bh) / 2);
    else {
      y = Math.max(b.y0 + Math.min(IY, (bh - ISO_H) / 2), Math.min(b.y1 - ISO_H - Math.min(IY, (bh - ISO_H) / 2), y));
      y = Math.min(Math.max(y, t.y - ISO_H + 120), t.y - 140); // and below the HUD
    }
    return { x: Math.round(x), y: Math.round(y) };
  }

  pick(world, sx, sy) {
    const k = this.renderer.pick(world, sx, sy);
    if (k.entity) return k;
    // A click on the way out drawn past a map's edge (a stair climbing out of
    // view, a quay running on, an arch): the exit it leads to.
    // (Only where the click found nothing on the map, or a tile right by that
    // exit: a raised terrace further in keeps its clicks.)
    const out = this.exitBeyond(world, sx, sy);
    if (!out) return k;
    if (k.tx != null && world.map.inBounds(k.tx, k.ty) && world.isExit(k.tx, k.ty)) return k; // an exit's own tile
    const near = k.tx != null && world.map.inBounds(k.tx, k.ty) && Math.abs(k.tx - out[0]) <= 1 && Math.abs(k.ty - out[1]) <= 1;
    // (Or one nobody can stand on: a tree or a wall in front of the way out.)
    const solid = k.tx != null && world.map.inBounds(k.tx, k.ty) && world.map.solid(k.tx, k.ty);
    if (k.tx == null || !world.map.inBounds(k.tx, k.ty) || near || solid) return { entity: null, tx: out[0], ty: out[1] };
    return k;
  }

  // Is e there to interact with at tile (x, y)? (iso.footprints; world.takesClicks.)
  occupies(world, e, x, y) {
    return isoOccupies(world, e, x, y);
  }

  // What a tap or click at a screen point means: pick(), then towardExit().
  tapPick(world, sx, sy) {
    return this.towardExit(world, sx, sy, this.pick(world, sx, sy));
  }

  // A click on the half of a tile toward an exit on the map's edge right
  // beside it (the stair's last step before the way out) goes through.
  // Applied to taps (control.js), not to pick(): the tile is still that tile.
  towardExit(world, sx, sy, k) {
    const m = world.map;
    if (k.entity || k.tx == null || !m.inBounds(k.tx, k.ty) || world.isExit(k.tx, k.ty)) return k;
    const r = this.renderer;
    const z = r.floorZ(world, k.tx + 0.5, k.ty + 0.5);
    const g = unproj(sx + world.cam.x, sy + world.cam.y, z, r.ox);
    const fx = g.gx - (k.tx + 0.5);
    const fy = g.gy - (k.ty + 0.5);
    for (const [dx, dy] of [[0, -1], [-1, 0], [0, 1], [1, 0]]) {
      const ex = k.tx + dx;
      const ey = k.ty + dy;
      if (!m.inBounds(ex, ey) || !world.isExit(ex, ey)) continue;
      // (An exit on the edge, leading off the map that way.)
      const onEdge = (dy === -1 && ey === 0) || (dx === -1 && ex === 0) || (dy === 1 && ey === m.h - 1) || (dx === 1 && ex === m.w - 1);
      if (onEdge && fx * dx + fy * dy > 0.2) return { entity: null, tx: ex, ty: ey };
    }
    return k;
  }

  // The exit tile a screen point leads to, if, on the ground at that exit's
  // height (or up to 480 px above it past a north or west edge, where the
  // way on climbs, or below it past a south or east edge, where it drops),
  // the point lies past the map's edge right beyond the exit (within its
  // width and a tile either side, and up to 12 tiles out); else null.
  exitBeyond(world, sx, sy) {
    const r = this.renderer;
    r.model(world);
    const m = world.map;
    let best = null;
    let bestD = Infinity;
    for (const ex of world.activeExits()) {
      if (ex.x == null || ex.y == null) continue;
      const w = ex.w || 1;
      const h = ex.h || 1;
      // Which edges it's on (a corner exit is on two), and so which ways are out.
      const sides = [ex.y === 0 && 'n', ex.x === 0 && 'w', ex.y + h === m.h && 's', ex.x + w === m.w && 'e'].filter(Boolean);
      for (const side of sides) {
        // The way on may climb or drop (a stair out of view): try the ground
        // at heights round the exit's floor.
        const z0 = r.floorZ(world, ex.x + 0.5, ex.y + 0.5);
        const a0 = side === 'n' || side === 's' ? ex.x : ex.y;
        const a1 = a0 + (side === 'n' || side === 's' ? w : h);
        // Past a north or west edge the way on leaves up the screen, so it
        // climbs (or is level); past a south or east edge it drops.
        const up = side === 'n' || side === 'w';
        for (let step = 0; step <= 26; step++) {
          const dz = (up ? 1 : -1) * (step * 20 - 40);
          const g = unproj(sx + world.cam.x, sy + world.cam.y, z0 + dz, r.ox);
          const along = side === 'n' || side === 's' ? g.gx : g.gy;
          if (along < a0 - 1 || along > a1 + 1) continue;
          const past = side === 'n' ? -g.gy : side === 'w' ? -g.gx : side === 's' ? g.gy - m.h : g.gx - m.w;
          if (past <= 0 || past > 12) continue;
          const score = past + Math.abs(dz) / 80; // (nearer, and nearer level, first)
          if (score < bestD) {
            bestD = score;
            const t = Math.min(a1 - 1, Math.max(a0, Math.floor(along)));
            best = side === 'n' ? [t, ex.y] : side === 's' ? [t, ex.y + h - 1] : side === 'w' ? [ex.x, t] : [ex.x + w - 1, t];
          }
        }
      }
    }
    return best;
  }

  hudHit(world, p) {
    if (inRect(p, { x: BAG_BTN.x - 6, y: 0, w: BAG_BTN.w + 12, h: BAG_BTN.h + 14 })) return 'bag';
    if (world.control.holding && inRect(p, { ...BANNER, w: world.control.bannerW || 0 })) return 'banner';
    return null;
  }

  hudHover(world, p) {
    return inRect(p, BAG_BTN);
  }

  onScreen(p) {
    return p.x >= 0 && p.y >= 0 && p.x < ISO_W && p.y < ISO_H;
  }

  mapDir(dir) {
    return dir ? this.keymap[dir] : dir;
  }

  // Can a click reach this tile (is any of it visible)?
  clickable(world, tx, ty) {
    const q = this.tileToScreen(world, tx, ty);
    const k = this.tapPick(world, q.x, q.y);
    if (k.entity) return isoOccupies(world, k.entity, tx, ty);
    return k.tx === tx && k.ty === ty;
  }

  // The center of a tile's top on screen.
  tileCenter(world, tx, ty) {
    const r = this.renderer;
    r.model(world);
    const c = r.iso.at(tx, ty);
    const z = r.sceneReady(world) && world.mapDef.iso.floor ? r.floorZ(world, tx + 0.5, ty + 0.5) : c ? r.top(c) ?? 0 : 0;
    const q = proj(tx + 0.5, ty + 0.5, z, r.ox);
    return { x: q.x - world.cam.x, y: q.y - world.cam.y };
  }

  // Where a player would click to reach a tile: a character or object drawn
  // standing on it, else a visible part of the tile (something in front may
  // hide its center), else its center.
  tileToScreen(world, tx, ty) {
    const e = world.entities.find((o) => !o.isPlayer && o.visible && o.isoRect && o.x === tx && o.y + o.h - 1 === ty);
    if (e) return { x: e.isoRect.x + e.isoRect.w / 2, y: e.isoRect.y + e.isoRect.h * 0.6 };
    // A door in a wall: the door itself, low on the wall's face.
    const r = this.renderer;
    const cell = r.model(world) && r.iso.at(tx, ty);
    if (cell && cell.kind === 'door') {
      for (const up of [12, 20, 28, 6]) {
        const q = proj(tx + 0.5, ty + 1, cell.z + up, r.ox);
        const p = { x: q.x - world.cam.x, y: q.y - world.cam.y }; // the middle of its south face
        const k = this.tapPick(world, p.x, p.y);
        if (k.entity ? isoOccupies(world, k.entity, tx, ty) : k.tx === tx && k.ty === ty) return p;
      }
    }
    const c = this.tileCenter(world, tx, ty);
    // Search the diamond, nearest the center first.
    const pts = [];
    for (let dy = -14; dy <= 14; dy += 2) {
      for (let dx = -28; dx <= 28; dx += 4) if (Math.abs(dx) / 32 + Math.abs(dy) / 16 < 0.95) pts.push([dx, dy]);
    }
    pts.sort((a, b) => Math.hypot(a[0] / 2, a[1]) - Math.hypot(b[0] / 2, b[1]));
    for (const [dx, dy] of pts) {
      const k = this.tapPick(world, c.x + dx, c.y + dy);
      if (k.entity ? isoOccupies(world, k.entity, tx, ty) : k.tx === tx && k.ty === ty) return { x: c.x + dx, y: c.y + dy };
    }
    // An exit hidden behind what's drawn over it (an arch, a tree): the way
    // out beyond it, which a click also takes (pick, exitBeyond), nearest first.
    if (world.isExit(tx, ty)) {
      for (let rad = 8; rad <= 160; rad += 8) {
        for (let a = 0; a < 16; a++) {
          const x = c.x + Math.cos((a / 16) * Math.PI * 2) * rad;
          const y = c.y + Math.sin((a / 16) * Math.PI * 2) * rad;
          if (!this.onScreen({ x, y })) continue;
          const k = this.tapPick(world, x, y);
          if (!k.entity && k.tx === tx && k.ty === ty) return { x, y };
        }
      }
    }
    return c;
  }

  // The no-black check (tests/iso-void.spec.js; also handy from the console:
  // moonshine.view.voidSurvey(moonshine.world)). Puts Cheryl on every tile
  // she can reach from where she stands, snaps the camera, and draws the
  // scene twice with two void colors: pixels that differ show the void.
  // Returns { tiles, views: [{ cam, tiles, uncovered }], worst: [{ x, y, png }] }
  // (the worst views with the void in magenta).
  voidSurvey(world, { shots = 3 } = {}) {
    const r = this.renderer;
    const p = world.player;
    const m = world.map;
    const saved = { x: p.x, y: p.y, fromX: p.fromX, fromY: p.fromY, cam: world.cam, camF: world.camF };
    const seen = new Set([`${p.x},${p.y}`]);
    const queue = [[p.x, p.y]];
    for (let i = 0; i < queue.length; i++) {
      const [x, y] = queue[i];
      if (i > 0 && world.isExit(x, y)) continue; // she leaves the map there
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const k = `${nx},${ny}`;
        if (seen.has(k) || !m.inBounds(nx, ny) || m.solid(nx, ny)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
    const mk = () => { const c = document.createElement('canvas'); c.width = ISO_W; c.height = ISO_H; return c.getContext('2d', { willReadFrequently: true }); };
    const a = mk();
    const b = mk();
    const c = mk();
    const draw = (ctx, color, sky = null) => { r.voidColor = color; r.skyColor = sky; r.draw(ctx, world); };
    const differ = (u, v, i) => Math.abs(u[i] - v[i]) > 8 || Math.abs(u[i + 1] - v[i + 1]) > 8 || Math.abs(u[i + 2] - v[i + 2]) > 8;
    const grow = (box, px, py) => {
      box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], py);
      box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], py);
    };
    // Walkable tiles (all of them, reachable or not): the sky never shows below a street.
    const streets = [];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (!m.solid(x, y)) streets.push([x, y]);
    const views = new Map();
    try {
      for (const [x, y] of queue) {
        p.x = p.fromX = x;
        p.y = p.fromY = y;
        world.snapCamera();
        // (A first draw puts her there: the cut-away works from where she was last drawn.)
        draw(a, '#ff00ff');
        draw(a, '#ff00ff');
        draw(b, '#00ff00');
        const da = a.getImageData(0, 0, ISO_W, ISO_H).data;
        const db = b.getImageData(0, 0, ISO_W, ISO_H).data;
        let n = 0;
        const box = [ISO_W, ISO_H, -1, -1]; // where on screen (x0, y0, x1, y1)
        for (let i = 0; i < da.length; i += 4) if (differ(da, db, i)) { n++; grow(box, (i / 4) % ISO_W, Math.floor(i / 4 / ISO_W)); }
        // The sky below a street: a sky pixel with a walkable floor higher
        // up the screen in its column (holes in the island, not the sky
        // above the skyline).
        let low = 0;
        const lowBox = [ISO_W, ISO_H, -1, -1];
        if (world.mapDef.iso && world.mapDef.iso.sky) {
          const top = new Array(ISO_W).fill(Infinity); // the highest street in each column
          for (const [sx, sy] of streets) {
            const q = this.tileCenter(world, sx, sy);
            if (q.y < -16 || q.y > ISO_H + 16) continue;
            for (let px = Math.max(0, Math.round(q.x) - 24); px <= Math.min(ISO_W - 1, Math.round(q.x) + 24); px++) top[px] = Math.min(top[px], q.y);
          }
          draw(c, '#ff00ff', '#00ff00');
          const dc = c.getImageData(0, 0, ISO_W, ISO_H).data;
          for (let i = 0; i < da.length; i += 4) {
            const px = (i / 4) % ISO_W;
            const py = Math.floor(i / 4 / ISO_W);
            if (py > top[px] + 4 && differ(da, dc, i)) { low++; grow(lowBox, px, py); }
          }
        }
        const key = `${world.cam.x},${world.cam.y}`;
        const v = views.get(key) || { cam: { ...world.cam }, tiles: [], uncovered: 0, box: null, skyLow: 0, skyBox: null, at: null, score: 0 };
        v.tiles.push(`${x},${y}`);
        if (n > v.uncovered) { v.uncovered = n; v.box = box; }
        if (low > v.skyLow) { v.skyLow = low; v.skyBox = lowBox; }
        if (n + low > v.score) { v.score = n + low; v.at = [x, y]; }
        views.set(key, v);
      }
      // The worst views, and the least bad (small gaps show best there),
      // with the void in magenta and the sky in green.
      const showing = [...views.values()].filter((v) => v.score > 0).sort((u, v) => v.score - u.score);
      const chosen = showing.length > shots ? [...showing.slice(0, shots), showing[showing.length - 1]] : showing;
      const worst = chosen.map((v) => {
        [p.x, p.y] = v.at;
        p.fromX = p.x;
        p.fromY = p.y;
        world.snapCamera();
        draw(a, '#ff00ff', '#00ff00');
        draw(a, '#ff00ff', '#00ff00');
        return { x: p.x, y: p.y, uncovered: v.uncovered, skyLow: v.skyLow, png: a.canvas.toDataURL('image/png') };
      });
      return { tiles: queue.length, views: [...views.values()].map(({ at, score, ...v }) => v), worst };
    } finally {
      r.voidColor = null;
      r.skyColor = null;
      Object.assign(p, { x: saved.x, y: saved.y, fromX: saved.fromX, fromY: saved.fromY });
      world.cam = saved.cam;
      world.camF = saved.camF;
    }
  }

  // The tiles Cheryl can reach from where she stands (not past an exit).
  reachable(world) {
    const p = world.player;
    const m = world.map;
    const seen = new Set([`${p.x},${p.y}`]);
    const queue = [[p.x, p.y]];
    for (let i = 0; i < queue.length; i++) {
      const [x, y] = queue[i];
      if (i > 0 && world.isExit(x, y)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const k = `${nx},${ny}`;
        if (seen.has(k) || !m.inBounds(nx, ny) || m.solid(nx, ny)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
    return queue;
  }

  // The "nothing floats" check (iso/support.js; tests/iso-support.spec.js):
  // every visible lower edge of the scene's and backdrop's pieces meets
  // something. Returns { pieces, failures, shots: [{ x, y, count, png }] }:
  // the views (from tiles Cheryl can reach) that show the most failures,
  // marked in magenta.
  supportSurvey(world, { shots = 4 } = {}) {
    const r = this.renderer;
    const p = world.player;
    const saved = { x: p.x, y: p.y, fromX: p.fromX, fromY: p.fromY, cam: world.cam, camF: world.camF };
    const c = document.createElement('canvas');
    c.width = ISO_W;
    c.height = ISO_H;
    const ctx = c.getContext('2d');
    const place = (x, y) => { p.x = p.fromX = x; p.y = p.fromY = y; world.snapCamera(); };
    try {
      // Every camera view a player can see.
      const views = new Map();
      for (const [x, y] of this.reachable(world)) {
        place(x, y);
        const k = `${world.cam.x},${world.cam.y}`;
        if (!views.has(k)) views.set(k, { x: world.cam.x, y: world.cam.y, w: ISO_W, h: ISO_H, tile: [x, y] });
      }
      r.draw(ctx, world); // (builds the backdrop's, floors', and standing pieces' lists)
      const scene = r.sceneFor(world) || [];
      const backdrop = r.backdropCache && r.backdropCache.iso === world.mapDef.iso ? r.backdropCache.list : [];
      // Everything in the renderer's drawing order.
      const order = [
        ...backdrop.map((d) => ({ d, backdrop: true })),
        ...(scene.length ? r.floorCache.layer.list.map((d) => ({ d })) : []),
        ...(scene.length ? r.itemCache.list.map((it) => ({ d: it.d, strip: it.strip })) : []),
        ...(r.frontLayer(world) ? r.frontCache.list.map((d) => ({ d, backdrop: true })) : []),
      ];
      const failures = supportFailures(r, order, [...views.values()]);
      // The views showing the most failures not yet shown.
      const left = new Set(failures);
      const out = [];
      const inView = (v, f) => f.edge.some(([x, y]) => x >= v.x && x < v.x + v.w && y >= v.y && y < v.y + v.h);
      while (out.length < shots && left.size) {
        let best = null;
        let bestN = 0;
        for (const v of views.values()) {
          let n = 0;
          for (const f of left) if (inView(v, f)) n++;
          if (n > bestN) { bestN = n; best = v; }
        }
        if (!best) break;
        place(...best.tile);
        r.draw(ctx, world);
        r.draw(ctx, world);
        const shown = failures.filter((f) => inView(best, f));
        markFailures(ctx, shown, r.cx, r.cy);
        for (const f of shown) left.delete(f);
        out.push({ x: best.tile[0], y: best.tile[1], count: shown.length, png: c.toDataURL('image/png') });
      }
      return { pieces: scene.length + backdrop.length, failures: failures.map(({ edge, gap, ...f }) => f), shots: out };
    } finally {
      Object.assign(p, { x: saved.x, y: saved.y, fromX: saved.fromX, fromY: saved.fromY });
      world.cam = saved.cam;
      world.camF = saved.camF;
    }
  }

  // Screenshots (JPEG data URLs) of the whole frame, HUD and all, from the
  // tiles Cheryl can reach, one per camera view at least `spacing` px from
  // the others: a sweep to page through (tests/iso-sweep.spec.js).
  sweep(game, world, { spacing = 96 } = {}) {
    const p = world.player;
    const saved = { x: p.x, y: p.y, fromX: p.fromX, fromY: p.fromY, cam: world.cam, camF: world.camF };
    const out = [];
    try {
      for (const [x, y] of this.reachable(world)) {
        p.x = p.fromX = x;
        p.y = p.fromY = y;
        world.snapCamera();
        if (out.some((o) => Math.abs(o.cam.x - world.cam.x) < spacing && Math.abs(o.cam.y - world.cam.y) < spacing)) continue;
        game.render();
        game.render();
        out.push({ x, y, cam: { ...world.cam }, jpg: game.display.buffer.toDataURL('image/jpeg', 0.85) });
      }
      return out;
    } finally {
      Object.assign(p, { x: saved.x, y: saved.y, fromX: saved.fromX, fromY: saved.fromY });
      world.cam = saved.cam;
      world.camF = saved.camF;
      game.render();
    }
  }

  playerScreenY(world) {
    const p = world.player;
    const q = this.renderer.worldToMap(world, p.px + TILE / 2, p.py + TILE / 2);
    return q.y - world.cam.y;
  }

  drawEmotes(ctx, world) {
    const small = world.ambient.small;
    for (const [e, em] of world.ambient.emotes) {
      const d = e.isoRect;
      if (!d || !e.visible) continue;
      const art = em.sheet ? loadSheet(em.sheet) : small;
      const img = art.frame(em.frame);
      if (!img) continue;
      const bob = Math.floor(em.t / 15) % 2;
      ctx.drawImage(img, Math.round(d.x + d.w / 2 - img.width), d.y - img.height * 2 - 2 - bob * 2, img.width * 2, img.height * 2);
    }
  }

  // Darkness with light pools, as in the SNES view: lights are circles on
  // the floor, so here they're 2:1 ellipses.
  drawDarkness(ctx, world) {
    const def = world.mapDef;
    let dark = def.darkness ?? def.dark;
    if (typeof dark === 'function') dark = safeCall(dark, world.api);
    if (!dark) return;
    const r = this.renderer;
    const asLight = (l) => (typeof l === 'number' ? { radius: l } : l);
    let mapLights = def.lights || [];
    if (typeof mapLights === 'function') mapLights = safeCall(mapLights, world.api) || [];
    const lights = mapLights.filter((l) => !l.when || safeCall(l.when, world.api)).map((l) => ({ wx: l.x * TILE + TILE / 2, wy: l.y * TILE + TILE / 2, r: l.radius, color: l.color }));
    for (const e of world.entities) {
      const l = e.visible && e.def.light && asLight(e.def.light);
      if (l) lights.push({ wx: e.px + (e.w * TILE) / 2, wy: e.py + (e.h * TILE) / 2, r: l.radius, color: l.color });
    }
    let pl = def.playerLight ?? world.content.playerLight;
    if (typeof pl === 'function') pl = safeCall(pl, world.api);
    if (pl) {
      pl = asLight(pl);
      lights.push({ wx: world.player.px + TILE / 2, wy: world.player.py + TILE / 2, r: pl.radius, color: pl.color });
    }
    const layer = world.layer('dark');
    layer.fillStyle = colorOf(def.darkColor || 'void');
    layer.fillRect(0, 0, ISO_W, ISO_H);
    const cx = world.cam.x;
    const cy = world.cam.y;
    const areas = def.lightArea || [[0, 0, world.map.w, world.map.h]];
    const clipTo = (c) => {
      c.beginPath();
      for (const [x, y, w, h] of areas) {
        const a = proj(x, y, 0, r.ox);
        const b = proj(x + w, y, 0, r.ox);
        const d = proj(x + w, y + h, 0, r.ox);
        const e = proj(x, y + h, 0, r.ox);
        // Up to the tallest thing in the area, so walls inside stay lit.
        c.moveTo(a.x - cx, a.y - cy - 160);
        c.lineTo(b.x - cx, b.y - cy - 160);
        c.lineTo(b.x - cx, b.y - cy);
        c.lineTo(d.x - cx, d.y - cy);
        c.lineTo(e.x - cx, e.y - cy);
        c.lineTo(e.x - cx, e.y - cy - 160);
        c.closePath();
      }
      c.clip();
    };
    const pools = lights.map((l) => {
      const q = r.worldToMap(world, l.wx, l.wy);
      return { x: q.x - cx, y: q.y - cy - 16, rx: l.r * HW * 1.414, ry: l.r * HW * 0.85, color: l.color };
    });
    layer.save();
    clipTo(layer);
    layer.globalCompositeOperation = 'destination-out';
    // Each pool cuts the dark with a smooth falloff (full light in the
    // middle third, easing out to nothing at its edge); where pools overlap
    // their cuts multiply, so they blend instead of ringing.
    const pool = (c, p, stops, color) => {
      c.save();
      c.translate(p.x, p.y);
      c.scale(1, p.ry / p.rx);
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, p.rx);
      for (const [at, a] of stops) gr.addColorStop(at, `rgba(${color}, ${a})`);
      c.fillStyle = gr;
      c.fillRect(-p.rx, -p.rx, p.rx * 2, p.rx * 2);
      c.restore();
    };
    for (const p of pools) pool(layer, p, [[0, 1], [0.35, 1], [0.6, 0.75], [0.8, 0.35], [1, 0]], '0, 0, 0');
    layer.restore();
    ctx.save();
    ctx.globalAlpha = Math.min(1, dark);
    ctx.drawImage(layer.canvas, 0, 0);
    ctx.restore();
    ctx.save();
    clipTo(ctx);
    ctx.globalCompositeOperation = 'screen';
    for (const p of pools) {
      if (!p.color) continue;
      const hex = colorOf(p.color);
      const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
      pool(ctx, p, [[0, 0.26], [0.4, 0.2], [0.75, 0.08], [1, 0]], rgb);
    }
    ctx.restore();
  }
}
