// Player control while exploring: keyboard stepping, click/tap-to-walk with
// A*, walking up to things to interact, using held items, the inventory
// button, and exits/triggers when the player arrives on a tile.

import { WIDTH, HEIGHT } from './display.js';
import { TILE } from './tilemap.js';
import { DIR_VEC, dirBetween } from './entity.js';
import { loadSheet } from './art.js';
import { uiIcons } from '../art/ui.js';
import { STYLES, drawBox, inRect } from './ui.js';
import { drawText, measure } from './text.js';
import { inArea, isInteractable, safeCall } from './world.js';
import { sfx, step } from './sound.js';

// What Cheryl says when an item is used on nothing in particular (content
// overrides it with defaults.nothingToUseOn).
// Ticks a held direction waits after turning Cheryl toward something on an
// open tile before she walks onto it (a tap is shorter than this).
const TURN_HOLD = 10;
const NOTHING_TO_USE_ON = "No. That isn't where that goes.";

const BAG_BTN = { x: WIDTH - 26, y: 3, w: 22, h: 22 };
// A little more forgiving than the drawn button, for fingers.
const BAG_HIT = { x: BAG_BTN.x - 4, y: 0, w: BAG_BTN.w + 8, h: BAG_BTN.h + 8 };
const HOLD_BANNER = { x: 4, y: 3, w: 0, h: 22 }; // width set when drawn
const DIRS = ['up', 'down', 'left', 'right'];

export class Control {
  static BAG_BTN = BAG_BTN;
  static BAG_HIT = BAG_HIT;
  static HOLD_BANNER = HOLD_BANNER;

  constructor(world) {
    this.world = world;
    this.icons = loadSheet(uiIcons);
    this.holding = null; // item id being used
    this.lastItem = null;
    this.reset();
  }

  reset() {
    this.path = null;
    this.goal = null; // [x, y] for plain walks
    this.pending = null; // { entity, item } to act on when we arrive
    this.waitT = 0;
    this.bump = 0;
    this.bufferedDir = null;
    this.bufferedConfirm = false;
    this.dragging = false;
    this.dragT = 0;
    this.holding = null;
    if (this.world) this.world.marker = null;
  }

  // A held item used on nothing in particular.
  useNowhere() {
    const w = this.world;
    this.holding = null;
    w.run((g) => g.describe(w.content.defaults?.nothingToUseOn || NOTHING_TO_USE_ON));
  }

  cancelMove() {
    this.useOnGround = false;
    this.path = null;
    this.goal = null;
    this.pending = null;
    this.world.marker = null;
    this.dragging = false;
  }

  get player() {
    return this.world.player;
  }

  // Called each tick while the player has control, before entities move.
  update(input) {
    for (const t of input.taps()) this.tap(t);
    const view = this.world.game.view;
    for (const d of DIRS) {
      if (input.pressed(d)) this.bufferedDir = view.mapDir(d);
    }
    if (input.pressed('confirm')) this.bufferedConfirm = true;
    if (input.pressed('cancel')) {
      if (this.holding) {
        this.holding = null;
        sfx('cancel');
      } else {
        this.openInventory();
        return;
      }
    }
    // Drag to steer (hold the pointer down and move it).
    const ptr = input.pointer;
    if (this.dragging) {
      if (!ptr.down) this.dragging = false;
      else if (++this.dragT % 6 === 0) {
        const { tx, ty } = view.pick(this.world, ptr.x, ptr.y);
        if (!this.goal || this.goal[0] !== tx || this.goal[1] !== ty) this.walkTo(tx, ty, false);
      }
    }
    // Pointer cursor hints on desktop.
    // (In the isometric view a mouse moving is enough; the SNES view waits for a click.)
    if (input.hover && (input.lastScheme === 'pointer' || (view.kind === 'iso' && input.hoverType === 'mouse'))) {
      // (A character or object, the bag, or a way out of the map.)
      const k = view.pick(this.world, input.hover.x, input.hover.y);
      const over = k.entity || view.hudHover(this.world, input.hover) || (view.kind === 'iso' && k.tx != null && this.world.isExit(k.tx, k.ty));
      this.world.game.display.canvas.style.cursor = over ? 'pointer' : 'default';
    }
  }

  // Called each tick after entities move. `input` is null when control is
  // suspended (dialog, inventory, cutscene).
  afterMove(input) {
    if (this.bump > 0) this.bump--;
    if (!input) return;
    const p = this.player;
    if (p.moving) return;
    const held = this.world.game.view.mapDir(input.dir());
    const dir = held || this.bufferedDir;
    this.bufferedDir = null;
    if (!held) this.turned = null;
    if (dir) {
      this.cancelMove();
      this.bufferedConfirm = false;
      this.stepKeyboard(dir, !!held);
      return;
    }
    if (this.bufferedConfirm) {
      this.bufferedConfirm = false;
      this.cancelMove();
      this.interactFront();
      return;
    }
    if (this.path && this.path.length) {
      this.followPath();
      return;
    }
    if (this.path) this.pathDone();
  }

  stepKeyboard(dir, held) {
    const p = this.player;
    const [dx, dy] = DIR_VEC[dir];
    if (this.world.canEnter(p, p.x + dx, p.y + dy)) {
      // Something to look at on the open tile ahead (a bucket, a floor eye):
      // a tap turns Cheryl to face it without stepping on, so Z reaches it.
      // Holding the key walks on after a moment; a second tap walks at once.
      // (Not within one big thing she's already standing on, like a rug.)
      const ahead = this.world.interactableAt(p.x + dx, p.y + dy);
      if (p.facing !== dir && ahead && !(ahead.x <= p.x && p.x < ahead.x + ahead.w && ahead.y <= p.y && p.y < ahead.y + ahead.h)) {
        p.facing = dir;
        this.turned = held ? { dir, t: 0 } : null;
        this.turnedAt = this.world.game.ticks; // tests read this (stepKey)
        return;
      }
      if (held && this.turned && this.turned.dir === dir && ++this.turned.t < TURN_HOLD) return;
      this.turned = null;
      p.startStep(dir);
      this.footstep();
      this.pushing = null;
    } else {
      p.facing = dir;
      // Pushing on into a character (three presses, or holding half a second)
      // asks him to step aside; one bump just turns Cheryl to face him.
      const w = this.world;
      const blocker = w.entities.find((o) => o !== p && o.directional && o.visible && o.occupies(p.x + dx, p.y + dy));
      if (blocker) {
        const push = this.pushing && this.pushing.e === blocker && this.pushing.dir === dir ? this.pushing : { e: blocker, dir, n: 0, t: 0 };
        push.n += held ? 0 : 1;
        push.t += held ? 1 : 0;
        this.pushing = push;
        if (push.n >= 3 || push.t >= 30) {
          const avoid = new Set([`${p.x},${p.y}`]);
          for (let k = 1; k <= 3; k++) avoid.add(`${p.x + dx * k},${p.y + dy * k}`);
          if (w.yieldTo(blocker, avoid)) this.pushing = null;
        }
      } else this.pushing = null;
      if (held && this.bump === 0) {
        sfx('bump');
        this.bump = 20;
      }
    }
  }

  followPath() {
    const p = this.player;
    // Walking to a character who has moved since: re-route to where they are.
    const pend = this.pending;
    if (pend && (pend.entity.x !== pend.at[0] || pend.entity.y !== pend.at[1])) {
      if (this.nearEnough(pend.entity)) {
        this.path = [];
        this.pathDone();
        return;
      }
      this.repath();
      if (!this.path.length) return;
    }
    const [nx, ny] = this.path[0];
    const dir = dirBetween(p.x, p.y, nx, ny);
    if (Math.abs(nx - p.x) + Math.abs(ny - p.y) !== 1) {
      this.repath();
      return;
    }
    if (this.world.canEnter(p, nx, ny)) {
      this.path.shift();
      this.waitT = 0;
      p.startStep(dir);
      this.footstep();
      return;
    }
    // Someone is in the way: wait a moment, then route around them. A
    // character in the way is asked to step aside (or a patroller turns back).
    this.waitT++;
    // (Before the re-route at 8 ticks, which restarts this count.)
    if (this.waitT === 6) {
      const w = this.world;
      const blocker = w.entities.find((o) => o !== p && o.directional && o.visible && o.occupies(nx, ny));
      if (blocker && !(this.pending && this.pending.entity === blocker)) {
        const avoid = new Set([`${p.x},${p.y}`, ...this.path.map(([x, y]) => `${x},${y}`)]);
        w.yieldTo(blocker, avoid);
      }
    }
    if (this.waitT === 8 || this.waitT % 30 === 0) this.repath();
    if (this.waitT > 150) this.cancelMove();
  }

  pathDone() {
    const p = this.player;
    this.path = null;
    this.world.marker = null;
    const pend = this.pending;
    this.pending = null;
    if (this.useOnGround && this.holding) {
      this.useOnGround = false;
      this.useNowhere();
      return;
    }
    if (!pend) return;
    const e = pend.entity;
    if (!this.world.entities.includes(e)) return;
    const spot = this.world.interactSpots(e).find((s) => s.x === p.x && s.y === p.y)
      || this.world.diagonalSpots(e).find((s) => s.x === p.x && s.y === p.y && this.world.zTarget(p.x, p.y, s.facing) === e);
    if (spot) {
      p.facing = spot.facing;
      this.act(e, pend.item);
    } else if (this.nearEnough(e)) {
      // A moving character ended up next to her (or on her tile): talk anyway.
      this.act(e, pend.item);
    } else if (e.moving && (pend.waits || 0) < 120) {
      // He's mid-step (his old and new tiles both count as taken, which can
      // hide the only free side): wait a beat and look again once he lands.
      this.pending = { ...pend, waits: (pend.waits || 0) + 1 };
      this.path = [];
    } else if ((pend.tries || 0) < 3 || ((e.x !== pend.at[0] || e.y !== pend.at[1]) && (pend.chases || 0) < 40)) {
      // The target moved (a running Kid) or was blocked: try again. Chasing
      // someone who keeps moving doesn't use up the three tries (up to 40
      // re-plans), so when he finally stops she still takes the last step.
      const moved = e.x !== pend.at[0] || e.y !== pend.at[1];
      this.pending = { ...pend, tries: (pend.tries || 0) + (moved ? 0 : 1), chases: (pend.chases || 0) + (moved ? 1 : 0) };
      this.repath();
      if (!this.path.length) {
        // No way to a free side right now, but he's close (a side briefly
        // taken, someone passing): keep the use pending and look again
        // shortly, for up to two seconds, instead of dropping it.
        const close = Math.abs(e.x - p.x) + Math.abs(e.y - p.y) <= 3;
        if (close && (pend.waits || 0) < 120) this.pending = { ...this.pending, waits: (pend.waits || 0) + 1, tries: Math.min(this.pending.tries, 2) };
        else this.pending = null;
      }
    }
  }

  // Is Cheryl beside (or on) entity e's footprint?
  nearEnough(e) {
    const p = this.player;
    const nx = Math.max(e.x, Math.min(e.x + e.w - 1, p.x));
    const ny = Math.max(e.y, Math.min(e.y + e.h - 1, p.y));
    return Math.abs(nx - p.x) + Math.abs(ny - p.y) <= 1;
  }

  repath() {
    const p = this.player;
    const w = this.world;
    if (this.pending) {
      this.pending.at = [this.pending.entity.x, this.pending.entity.y];
      const spots = w.interactSpots(this.pending.entity);
      let path = w.pathFor(p, spots.map((s) => [s.x, s.y]));
      // No side reachable: a diagonal approach, if there is one.
      if (!path) path = w.pathFor(p, w.diagonalSpots(this.pending.entity).map((s) => [s.x, s.y]));
      if (!path) path = w.pathFor(p, [[this.pending.entity.x, this.pending.entity.y]], { closest: true });
      this.setPath(path);
    } else if (this.goal) {
      this.setPath(w.pathFor(p, [this.goal], { closest: true }));
    }
  }

  setPath(path) {
    this.path = path || [];
    this.waitT = 0;
    const end = this.path.length ? this.path[this.path.length - 1] : [this.player.x, this.player.y];
    if (this.path.length) this.world.marker = { x: end[0], y: end[1], t: this.world.marker?.t ?? 0, persist: true };
    else this.world.marker = null;
  }

  walkTo(tx, ty, ping = true) {
    this.pending = null;
    this.goal = [tx, ty];
    this.repath();
    if (ping && this.world.marker) this.world.marker.t = 0;
  }

  approach(e, item) {
    this.goal = null;
    this.pending = { entity: e, item, at: [e.x, e.y] };
    // Already beside a character who moves (or sharing her tile): no walk.
    if (e.directional && this.nearEnough(e) && !this.player.moving) {
      this.pending = null;
      this.act(e, item);
      return;
    }
    this.repath();
    if (this.world.marker) this.world.marker.t = 0;
  }

  entityAtPoint(sx, sy) {
    const w = this.world;
    const wx = sx + w.cam.x;
    const wy = sy + w.cam.y;
    const tx = Math.floor(wx / TILE);
    const ty = Math.floor(wy / TILE);
    const list = w.entities.filter((e) => !e.isPlayer && e.visible && isInteractable(e)).sort((a, b) => b.sortY - a.sortY);
    for (const e of list) if (e.hit(wx, wy)) return e;
    const at = (x, y) => w.pickEntity(list.filter((e) => x >= e.x && y >= e.y && x < e.x + e.w && y < e.y + e.h));
    let e = at(tx, ty);
    // A click on something tall drawn on the overhead layer (a tree's canopy,
    // a lamp's top) reaches a hotspot one or two tiles below it.
    for (let k = 1; !e && k <= 2 && w.map.tile('overhead', tx, ty + k - 1); k++) e = at(tx, ty + k);
    return e;
  }

  tap(t) {
    // Taps in the letterbox, outside the 256×224 frame, aren't world taps
    // (the phone touch bar below the frame is handled first).
    if (this.world.game.display.touchBarHit && this.world.game.display.touchBarHit(t)) {
      this.openInventory();
      return;
    }
    const w = this.world;
    const view = w.game.view;
    if (!view.onScreen(t)) return;
    const hud = view.hudHit(w, t);
    if (hud === 'bag') {
      this.openInventory();
      return;
    }
    if (hud === 'banner') {
      this.holding = null;
      sfx('cancel');
      return;
    }
    // (The isometric view: a tap on the half of a tile toward an exit on the
    // map's edge right beside it goes through.)
    const picked = view.tapPick ? view.tapPick(w, t.x, t.y) : view.pick(w, t.x, t.y);
    const e = picked.entity;
    if (e) {
      this.approach(e, this.holding);
      return;
    }
    const tx = picked.tx;
    let ty = picked.ty;
    if (tx == null || !w.map.inBounds(tx, ty)) return;
    // A door is drawn two tiles tall over a one-tile exit: a tap on the wall
    // tile right above an exit goes to the exit.
    if (w.map.solid(tx, ty) && !w.isExit(tx, ty) && w.isExit(tx, ty + 1)) ty += 1;
    // Holding an item and tapping terrain (water, a wall) or the ground right
    // beside her means "use it there": she walks over, says it doesn't go
    // there, and puts it away. Tapping open floor farther off is just
    // walking, and she keeps holding it (to get closer to the real target).
    const p = this.player;
    const useThere = this.holding && (w.map.solid(tx, ty) || Math.abs(tx - p.x) + Math.abs(ty - p.y) <= 1);
    this.walkTo(tx, ty);
    if (useThere) this.useOnGround = true;
    this.dragging = true;
    this.dragT = 0;
  }

  interactFront() {
    const p = this.player;
    const w = this.world;
    const e = w.zTarget(p.x, p.y, p.facing, p, { underfoot: !!this.holding });
    if (e) {
      this.act(e, this.holding);
    } else if (this.holding) {
      this.useNowhere();
    }
  }

  act(e, item) {
    this.cancelMove();
    if (item) this.holding = null;
    this.world.run(() => this.world.interactWith(e, item));
  }

  openInventory() {
    const w = this.world;
    this.cancelMove();
    this.holding = null;
    if (w.hintState && w.hintState.untilBag) w.hintState = null;
    w.run(async () => {
      // Looking at an item shows its text, then returns to the bag.
      for (;;) {
        const r = await w.inventory.show(w.state.inventory, this.lastItem);
        if (r && r.look) {
          this.lastItem = r.look;
          await w.examineItem(r.look);
          continue;
        }
        if (r && r.use) {
          this.holding = r.use;
          this.lastItem = r.use;
        }
        return;
      }
    });
  }

  // A footstep sound for the tile Cheryl steps onto: the tile's `step` id
  // (e.g. 'step_splash'), else the map's `step`, else 'step'.
  footstep() {
    const w = this.world;
    const p = this.player;
    const t = w.map.tile('detail', p.x, p.y) || w.map.tile('ground', p.x, p.y);
    step((t && t.props.step) || w.mapDef.step || 'step');
  }

  // The player finished a step onto a new tile.
  arrived() {
    const w = this.world;
    if (w.busy) return;
    const p = this.player;
    const def = w.mapDef;
    const here = (def.exits || []).filter((ex) => inArea(ex, p.x, p.y));
    const exit = here.find((ex) => !ex.when || safeCall(ex.when, w.api));
    const stepBack = async (g) => {
      if (p.lastFrom) await g.movePlayer([p.lastFrom[0], p.lastFrom[1]]);
    };
    // A closed exit that explains itself: say why, then step back off it.
    const closed = !exit && here.find((ex) => ex.blocked);
    if (closed) {
      this.cancelMove();
      this.bufferedDir = null;
      w.run(async (g) => {
        const why = closed.blocked;
        if (typeof why === 'function') await why(g);
        else await g.describe(...(Array.isArray(why) ? why : [why]));
        await stepBack(g);
      });
      return;
    }
    if (exit) {
      this.cancelMove();
      this.bufferedDir = null;
      w.run(async (g) => {
        // `confirm: 'Go down?'` asks first; "Not yet" steps back.
        if (exit.confirm) {
          const i = await g.choose(exit.confirm, exit.choices || ['Yes', 'Not yet']);
          if (i !== 0) return stepBack(g);
        }
        if (exit.run) return exit.run(g);
        const multi = (exit.w || 1) > 1 || (exit.h || 1) > 1;
        const x = exit.at[0] + (multi ? p.x - exit.x : 0);
        const y = exit.at[1] + (multi ? p.y - exit.y : 0);
        sfx(exit.sfx || 'door');
        return g.changeMap(exit.to, x, y, exit.facing || p.facing);
      });
      return;
    }
    const trig = (def.triggers || []).find((tr) => inArea(tr, p.x, p.y) && (!tr.when || safeCall(tr.when, w.api)));
    if (trig) {
      if (trig.stop !== false) this.cancelMove();
      w.run(trig.run);
    }
  }

  drawHud(ctx) {
    // Inventory button
    ctx.save();
    ctx.globalAlpha = 0.9;
    drawBox(ctx, BAG_BTN.x, BAG_BTN.y, BAG_BTN.w, BAG_BTN.h, STYLES.npc);
    ctx.drawImage(this.icons.frame('bag'), BAG_BTN.x + 3, BAG_BTN.y + 3);
    ctx.restore();
    // "Using" banner
    if (this.holding) {
      const def = this.world.content.items[this.holding] || {};
      const text = `Use ${def.name || this.holding} on…`;
      const wdt = measure(text) + 34;
      this.bannerW = wdt;
      drawBox(ctx, HOLD_BANNER.x, HOLD_BANNER.y, wdt, HOLD_BANNER.h, STYLES.cheryl);
      const icon = this.world.inventory.icon(this.holding);
      if (icon) ctx.drawImage(icon, HOLD_BANNER.x + 3, HOLD_BANNER.y + 3);
      drawText(ctx, text, HOLD_BANNER.x + 22, HOLD_BANNER.y + 7, { color: STYLES.cheryl.text });
    }
  }
}
