// Boot and main loop. `startGame(content)` builds the display, input, and UI,
// shows the title screen (or jumps straight into the world when debug URL
// parameters say so), and runs a fixed 60 Hz update with rendering on every
// animation frame.

import { Display } from './display.js';
import { drawBox, STYLES } from './ui.js';
import { loadSheet } from './art.js';
import { uiIcons } from '../art/ui.js';
import { Input } from './input.js';
import { Effects } from './effects.js';
import { World } from './world.js';
import { chooseView, makeView } from './view.js';
import { newState, hasSave, loadSave, clearSave, validateState } from './save.js';
import { readDebugParams } from './debug.js';
import { unlockAudio } from './sound.js';

const STEP = 1000 / 60;

export function makeRng(seed) {
  let s = seed >>> 0 || 1;
  const next = () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (min, max) => min + Math.floor(next() * (max - min + 1)) };
}

export class Game {
  constructor(content, parent) {
    this.content = content;
    this.debug = readDebugParams(content);
    this.rng = makeRng(this.debug.seed ?? Date.now());
    // The presentation: the SNES view, or the isometric one (?view=iso).
    this.view = makeView(chooseView());
    this.view.attach?.(this);
    this.display = new Display(parent, this.view.display);
    this.input = new Input(this.display);
    this.input.onGesture = unlockAudio;
    this.effects = new Effects();
    this.textbox = this.view.makeTextBox();
    this.textbox.now = () => this.ticks;
    this.inventory = this.view.makeInventory(content.items || {});
    this.ticks = 0;
    // Smoothed milliseconds per update tick and per rendered frame (CPU time
    // in our code; the browser's compositing comes on top). ?debug=1 shows it.
    this.perf = { update: 0, render: 0, worstRender: 0 };
    this.scene = null;

    if (this.debug.start) {
      this.startWorld(validateState(this.debug.state, content), { runNewGame: false });
      if (this.debug.run) {
        const script = content.scripts?.[this.debug.run];
        if (script) this.world.run(script);
        else console.warn(`[debug] no script "${this.debug.run}" in content.scripts`);
      }
    } else {
      this.scene = this.view.makeTitle(this, titleState());
      this.effects.fadeAlpha = 1;
      this.effects.fade('in', 0.6);
    }
    this.last = performance.now();
    this.acc = 0;
    this.testClock = !!this.debug.testClock;
    this.test = this.testClock ? makeTestClock(this) : null;
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  async startFromTitle(choice) {
    await this.effects.fade('out', 0.4);
    this.input.flush();
    const saved = choice === 'continue' ? loadSave() : null;
    try {
      if (saved) this.startWorld(validateState(saved, this.content), { runNewGame: false });
      else throw null;
    } catch (err) {
      // No save, or a save this build can't load: start fresh.
      if (err) console.error('[save] could not load the saved game; starting a new one', err);
      if (choice !== 'continue') clearSave();
      this.startWorld(newState(this.content.start), { runNewGame: true });
    }
    await this.effects.fade('in', 0.4);
  }

  // Leave the world for the title screen (used by the end-of-slice card).
  async backToTitle() {
    if (this.effects.fadeAlpha < 1) await this.effects.fade('out', 0.6);
    this.input.flush();
    this.card = null;
    this.world = null;
    this.scene = this.view.makeTitle(this, titleState());
    this.effects.setLight([], 0);
    await this.effects.clear(0);
    await this.effects.fade('in', 0.6);
  }

  startWorld(state, { runNewGame }) {
    this.world = new World(this, state);
    this.scene = this.world;
    if (runNewGame && this.content.onNewGame) this.world.run(this.content.onNewGame);
    // A loaded game (Continue, or a debug start) runs content.onLoad first:
    // old-save fixes that need the script API. Each runs once, in order, and
    // one that throws is logged and skipped so the game still loads.
    const onLoad = [this.content.onLoad || []].flat();
    if (!runNewGame && onLoad.length) {
      this.world.run(async (g) => {
        for (const fn of onLoad) {
          try {
            await fn(g);
          } catch (err) {
            console.error('[save] an onLoad function failed; skipping it', err);
          }
        }
      });
    }
    if (this.world.mapDef.onEnter) this.world.run(this.world.mapDef.onEnter);
  }

  frame(now) {
    // Ask for the next frame first, so an error below can't stop the loop.
    requestAnimationFrame(this.frame);
    let dt = now - this.last;
    this.last = now;
    if (dt > 250) dt = STEP; // tab was hidden; don't fast-forward
    // Snap near-whole frame times so 60 Hz displays get exactly one tick per frame.
    const whole = Math.round(dt / STEP);
    if (whole >= 1 && Math.abs(dt - whole * STEP) < 1.5) dt = whole * STEP;
    this.acc += dt;
    let n = 0;
    // Under the test clock (?testclock=1) the game advances only when a
    // test steps it (this.test, below); frames still draw.
    if (this.testClock) this.acc = 0;
    while (this.acc >= STEP - 0.01 && n < 8) {
      const t0 = performance.now();
      guard('update', () => this.update());
      this.perf.update = this.perf.update * 0.95 + (performance.now() - t0) * 0.05;
      this.acc -= STEP;
      n++;
    }
    if (n === 8) this.acc = 0;
    const t1 = performance.now();
    guard('render', () => this.render());
    const ms = performance.now() - t1;
    this.perf.render = this.perf.render * 0.95 + ms * 0.05;
    this.perf.worstRender = Math.max(this.perf.worstRender * 0.999, ms);
  }

  update() {
    this.ticks++;
    // Dialogue goes below the frame on tall phones (set before boxes open).
    const area = this.display.dialogArea;
    const below = !!(area && this.world && this.scene === this.world);
    this.textbox.below = below ? { w: area.w, h: area.h } : null;
    this.textbox.toLocal = below ? (t) => (t.cx == null ? t : this.display.dialogLocal(t.cx, t.cy)) : null;
    this.input.tick();
    this.scene.update(this.input);
    this.effects.update();
  }

  // Dialogue drawn below the frame on tall phones (null when not in use).
  dialogImage() {
    const tb = this.textbox;
    if (!tb.below || !tb.open) return null;
    if (!this.dialogCanvas || this.dialogCanvas.width !== tb.below.w || this.dialogCanvas.height !== tb.below.h) {
      this.dialogCanvas = document.createElement('canvas');
      this.dialogCanvas.width = tb.below.w;
      this.dialogCanvas.height = tb.below.h;
    }
    const ctx = this.dialogCanvas.getContext('2d');
    ctx.clearRect(0, 0, tb.below.w, tb.below.h);
    tb.draw(ctx);
    return this.dialogCanvas;
  }

  // The big bag button under the frame on portrait phones (null to hide).
  touchBarImage() {
    const w = this.world;
    if (!this.display.touchBar || !w || this.scene !== w || w.busy || w.textbox.open || w.inventory.open || w.picture) return null;
    if (!this.barCanvas) {
      const c = document.createElement('canvas');
      c.width = 48;
      c.height = 48;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      drawBox(ctx, 0, 0, 48, 48, STYLES.npc);
      ctx.drawImage(loadSheet(uiIcons).frame('bag'), 8, 8, 32, 32);
      this.barCanvas = c;
    }
    return this.barCanvas;
  }

  // A snapshot for tests and the console.
  snapshot() {
    const w = this.world;
    if (!w || this.scene !== w) return { scene: 'title', view: this.view.kind };
    const p = w.player;
    return {
      scene: 'world',
      view: this.view.kind,
      map: w.state.map,
      x: p.x,
      y: p.y,
      facing: p.facing,
      moving: p.moving,
      busy: w.busy > 0,
      idle: !p.moving && !w.busy && !w.control.path && !w.textbox.open && !w.inventory.open,
      text: w.textbox.open ? w.textbox.pageText() : null,
      speaker: w.textbox.open ? w.textbox.active.speaker : null,
      choice: w.textbox.open && w.textbox.active.choice ? w.textbox.active.choice.options : null,
      inventoryOpen: w.inventory.open,
      holding: w.control.holding,
      flags: { ...w.state.flags },
      looks: { ...(w.state.looks || {}) },
      lighting: w.lighting,
      picture: !!w.picture,
      card: this.card ? this.card.text : null,
      hint: w.hintState ? w.hintState.text : null,
      items: [...w.state.inventory],
      entities: w.entities.filter((e) => !e.isPlayer).map((e) => ({ id: e.id, x: e.x, y: e.y, facing: e.facing })),
    };
  }

  // Where tile (tx, ty)'s center is on screen, scaled to the SNES frame's
  // 256×224 whichever view is on, as [x, y]: tests' "is it on screen" checks.
  // A tile hidden behind something drawn in front of it counts as off screen.
  tileScreen(tx, ty) {
    if (this.view.clickable && !this.view.clickable(this.world, tx, ty)) return [-1000, -1000];
    const p = this.view.tileToScreen(this.world, tx, ty);
    return [(p.x * 256) / this.display.width, (p.y * 224) / this.display.height];
  }

  // Client coordinates of a UI element's center in whichever view is on,
  // for tests: 'center', 'top' (the middle of the top edge), 'bag' (the bag
  // button), 'slot' (inventory slot `arg`), 'look' / 'use' / 'close' (the
  // inventory's buttons), 'title' (title option `arg`).
  uiToClient(name, arg = 0) {
    const W = this.display.width;
    const H = this.display.height;
    const mid = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    let p;
    if (name === 'center') p = { x: W / 2, y: H / 2 };
    else if (name === 'top') p = { x: W / 2, y: Math.round(H / 22) };
    else if (name === 'bag') p = mid(this.view.kind === 'iso' ? this.view.bagButton : { x: W - 26, y: 3, w: 22, h: 22 });
    else if (name === 'slot') {
      const inv = this.inventory;
      const L = inv.L;
      const row = Math.floor(arg / L.COLS) - (inv.openState?.scroll || 0);
      p = { x: L.GRID_X + (arg % L.COLS) * L.SLOT + L.SLOT / 2, y: L.GRID_Y + row * L.SLOT + L.SLOT / 2 };
    } else if (['look', 'use', 'close'].includes(name)) p = mid(this.inventory.L.BUTTONS.find(([a]) => a === name)[1]);
    else if (name === 'title') p = mid(this.scene.rects[arg]);
    else throw new Error(`uiToClient: no "${name}"`);
    return this.display.toClient(p.x, p.y);
  }

  // Client coordinates of the center of tile (tx, ty) on screen, for tests.
  tileToClient(tx, ty) {
    const p = this.view.tileToScreen(this.world, tx, ty);
    return this.display.toClient(p.x, p.y);
  }

  render() {
    const ctx = this.display.bctx;
    this.scene.draw(ctx);
    this.effects.applyFade(ctx);
    if (this.card) this.view.drawCard(ctx, this.card.text);
    this.display.present(this.effects.waveParams(), this.touchBarImage(), this.dialogImage());
  }
}

function titleState() {
  const save = hasSave() ? loadSave() : null;
  return { canContinue: !!save, finished: !!(save && save.flags && save.flags['game.complete']) };
}

// The test clock: tests advance the game a tick at a time instead of
// waiting on the wall clock. Promise continuations (scripts' awaits) run
// after every tick, as they do between real frames, and the page yields to
// the browser every 30 ticks so images can load and timers fire.
function makeTestClock(game) {
  // Game time waits while the view's art is still loading (a few seconds at most).
  const settle = async () => {
    const t0 = performance.now();
    while (game.view.loading?.() && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 10));
  };
  const tick = async (i) => {
    if (i % 10 === 0) await settle();
    guard('update', () => game.update());
    await null;
    await null;
    if (i % 30 === 29) await new Promise((r) => setTimeout(r, 0));
  };
  return {
    clock: true,
    // Advance n ticks (1/60 s each), then draw.
    async step(n = 1) {
      for (let i = 0; i < n; i++) await tick(i);
      guard('render', () => game.render());
      return game.ticks;
    },
    // Advance until pred() holds, up to maxTicks of game time and at least
    // minMs of real time (for things outside the game, like image loads).
    // Resolves true, or false on timeout.
    async until(pred, maxTicks = 480, minMs = 0) {
      const t0 = performance.now();
      for (let i = 0; ; i++) {
        let ok = false;
        try { ok = !!pred(); } catch { ok = false; }
        if (ok) {
          guard('render', () => game.render());
          return true;
        }
        if (i >= maxTicks && performance.now() - t0 >= minMs) return false;
        await tick(i);
        if (i % 10 === 9) guard('render', () => game.render());
      }
    },
  };
}

function guard(what, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`[game] ${what}`, err);
  }
}

export function startGame(content, parent = document.body) {
  const game = new Game(content, parent);
  // Test and console hook.
  window.moonshine = game;
  return game;
}
