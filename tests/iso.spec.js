// The isometric view (?view=iso): the same game drawn at 640×480 in 2:1
// dimetric. Boot, walk by keyboard and by click, talk, use an item, change
// maps, save in one view and continue in the other, and every map renders.
import { test, expect } from './fixtures.js';
import { boot, snap, waitFor, waitIdle, waitText, readAll, press, shot } from './helpers.js';

const COURT = '?view=iso&map=cistern_court&seed=3';

async function clickTile(page, x, y) {
  const p = await page.evaluate(([x, y]) => window.moonshine.tileToClient(x, y), [x, y]);
  await page.mouse.click(p.x, p.y);
}

test.describe('isometric view', () => {
  test('boots into the isometric view at 640×480 and remembers the choice', async ({ page }) => {
    const errors = await boot(page, '?view=iso');
    expect(await page.evaluate(() => [window.moonshine.view.kind, window.moonshine.display.width, window.moonshine.display.height])).toEqual(['iso', 640, 480]);
    await shot(page, 'iso-title');
    // The choice is remembered; ?view=snes switches back.
    await page.goto('/');
    await page.waitForFunction(() => window.moonshine && window.moonshine.scene);
    expect(await page.evaluate(() => window.moonshine.view.kind)).toBe('iso');
    await page.goto('/?view=snes');
    await page.waitForFunction(() => window.moonshine && window.moonshine.scene);
    expect(await page.evaluate(() => [window.moonshine.view.kind, window.moonshine.display.width])).toEqual(['snes', 256]);
    expect(errors).toEqual([]);
  });

  test('new game from the title plays the opening in the isometric view', async ({ page }) => {
    const errors = await boot(page, '?view=iso&seed=3');
    await page.waitForTimeout(700);
    await press(page, 'Enter');
    await waitText(page, 10000);
    const s = await snap(page);
    expect(s.view).toBe('iso');
    expect(s.map).toBe('cistern_court');
    await shot(page, 'iso-opening');
    expect(errors).toEqual([]);
  });

  test('keyboard: arrows walk the grid along the screen diagonals', async ({ page }) => {
    const errors = await boot(page, `${COURT}&x=8&y=18`);
    await waitIdle(page);
    // Up walks the grid's up (up-right on screen), Left its left (up-left).
    await press(page, 'ArrowUp');
    await waitIdle(page);
    expect((await snap(page)).y).toBe(17);
    await press(page, 'ArrowLeft');
    await waitIdle(page);
    expect((await snap(page)).x).toBe(7);
    await press(page, 'ArrowDown');
    await waitIdle(page);
    await press(page, 'ArrowRight');
    await waitIdle(page);
    const s = await snap(page);
    expect([s.x, s.y]).toEqual([8, 18]);
    expect(errors).toEqual([]);
  });

  test('click to walk, click a character to talk, Z to read on', async ({ page }) => {
    const errors = await boot(page, `${COURT}&x=8&y=18`);
    await waitIdle(page);
    await clickTile(page, 11, 20);
    await waitFor(page, () => { const s = window.moonshine.snapshot(); return s.x === 11 && s.y === 20 && s.idle; }, null, 10000);
    await clickTile(page, 2, 16); // the Old Man
    await waitText(page, 10000);
    const s = await snap(page);
    expect(s.speaker).toBe('Old Man');
    await shot(page, 'iso-talk');
    await readAll(page);
    expect(errors).toEqual([]);
  });

  test('use an item from the bag by keyboard', async ({ page }) => {
    const errors = await boot(page, `${COURT}&x=3&y=17&facing=left&items=soap`);
    await waitIdle(page);
    await press(page, 'x');
    await waitFor(page, () => window.moonshine.snapshot().inventoryOpen);
    await shot(page, 'iso-bag');
    await press(page, 'z'); // Use the soap
    await waitFor(page, () => window.moonshine.snapshot().holding === 'soap');
    await press(page, 'z'); // on the Old Man, to her left
    await waitText(page, 8000);
    expect((await snap(page)).holding).toBe(null);
    await readAll(page);
    expect(errors).toEqual([]);
  });

  test('a door in a wall takes a click; save in one view, continue in the other', async ({ page }) => {
    const errors = await boot(page, '?view=iso&map=cistern_court&x=5&y=14&seed=3&save=1');
    await waitIdle(page);
    await clickTile(page, 3, 11); // the flat's door, set into the wall
    await waitFor(page, () => window.moonshine.snapshot().map === 'flat', null, 10000);
    await waitIdle(page);
    await shot(page, 'iso-flat');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('moonshine.save.v1')));
    expect(saved.map).toBe('flat');
    // Continue in the SNES view.
    await page.goto('/?view=snes');
    await page.waitForFunction(() => window.moonshine && window.moonshine.scene);
    await page.waitForTimeout(700);
    await press(page, 'Enter'); // Continue
    await waitFor(page, () => window.moonshine.snapshot().scene === 'world');
    let s = await snap(page);
    expect([s.view, s.map]).toEqual(['snes', 'flat']);
    // And back.
    await page.goto('/?view=iso');
    await page.waitForFunction(() => window.moonshine && window.moonshine.scene);
    await page.waitForTimeout(700);
    await press(page, 'Enter');
    await waitFor(page, () => window.moonshine.snapshot().scene === 'world');
    s = await snap(page);
    expect([s.view, s.map]).toEqual(['iso', 'flat']);
    expect(errors).toEqual([]);
  });

  test('a picture shows full screen at 640×480', async ({ page }) => {
    const errors = await boot(page, `${COURT}&x=5&y=5`);
    await waitIdle(page);
    await page.evaluate(() => window.moonshine.world.run((g) => g.showPicture((ctx) => { ctx.fillStyle = '#3060a0'; ctx.fillRect(0, 0, 256, 224); }, { fade: 0 })));
    await waitFor(page, () => window.moonshine.snapshot().picture);
    await page.waitForTimeout(100);
    const px = await page.evaluate(() => Array.from(window.moonshine.display.bctx.getImageData(320, 240, 1, 1).data.slice(0, 3)));
    expect(px).toEqual([48, 96, 160]);
    expect(errors).toEqual([]);
  });

  test("a later act's change to a hand-built map shows, and an act can extend the scene", async ({ page }) => {
    const errors = await boot(page, '?view=iso&map=cistern_court&x=8&y=18&seed=3');
    await waitIdle(page);
    await page.waitForFunction(() => window.moonshine.view.renderer.sceneReady(window.moonshine.world), null, { timeout: 10000 });
    const r = await page.evaluate(async () => {
      const g = window.moonshine;
      const w = g.world;
      const def = w.mapDef;
      // A later act patches a tile under a flag the scene doesn't follow...
      const base = def.patches;
      const someTile = def.legend[Object.keys(def.legend)[0]];
      def.patches = (api) => [...((base && base(api)) || []), ...(api.flag('test.later') ? [['detail', 10, 20, someTile]] : [])];
      // ...and extends the scene with a piece of its own.
      def.iso.extend = [(api, list, kit) => { if (api.flag('test.later')) kit.add(list, 'cistern', 'stool', 12, 20, 0); return list; }];
      w.api.setFlag('test.later');
      g.render();
      const ren = g.view.renderer;
      const list = ren.sceneFor(w);
      const out = {
        net: [...ren.netCells],
        drawnAtCell: list.some((d) => d.x0 === 10 && d.y0 === 20),
        extended: list.some((d) => d.f === 'stool' && d.x0 === 12 && d.y0 === 20),
      };
      def.patches = base;
      delete def.iso.extend;
      return out;
    });
    expect(r.net).toContain('10,20');
    expect(r.drawnAtCell).toBe(false); // the scene's cobble there gives way to the converter's cell
    expect(r.extended).toBe(true);
    expect(errors).toEqual([]);
  });

  test('a map\'s sky and backdrop fill the void behind the scene, and backdrop pieces take no clicks', async ({ page }) => {
    const errors = await boot(page, '?view=iso&map=cistern_court&x=1&y=8&seed=3');
    await waitIdle(page);
    await waitFor(page, () => window.moonshine.view.renderer.sceneReady(window.moonshine.world), null, 10000);
    // The court's floors alone (whatever its builder fills it with), so
    // there's void to fill.
    await page.evaluate(() => {
      const g = window.moonshine;
      const iso = g.world.mapDef.iso;
      window.savedIso = { ...iso };
      for (const k of ['sky', 'backdrop', 'far', 'extend']) delete iso[k];
      const scene = iso.scene;
      iso.scene = (api) => scene(api).filter((d) => d.layer === 0);
      g.view.renderer.sceneCache = null;
    });
    const voidAt = () => window.moonshine.view.voidSurvey(window.moonshine.world, { shots: 0 }).views.reduce((n, v) => n + v.uncovered, 0);
    const before = await page.evaluate(`(${voidAt})()`);
    expect(before).toBeGreaterThan(0);
    // A backdrop piece beyond the map's north corner, in the void.
    await page.evaluate(() => {
      const iso = window.moonshine.world.mapDef.iso;
      iso.backdrop = (g, kit) => { const l = []; kit.add(l, 'cistern', 'lemon_tree', -2, 4, 0); return l; };
    });
    await waitFor(page, () => !window.moonshine.view.loading());
    await page.waitForTimeout(100);
    const r = await page.evaluate(`(() => {
      const g = window.moonshine;
      const ren = g.view.renderer;
      g.render();
      const piece = ren.backdropCache.list[0];
      return { picked: ren.hits.some((h) => h.d === piece), voidWith: (${voidAt})() };
    })()`);
    expect(r.picked).toBe(false);
    expect(r.voidWith).toBeLessThan(before); // (it's drawn)
    // A sky fills the rest.
    const after = await page.evaluate(() => { window.moonshine.world.mapDef.iso.sky = { top: '#4070c0', bottom: '#a0c8e8' }; return window.moonshine.view.voidSurvey(window.moonshine.world, { shots: 0 }).views.filter((v) => v.uncovered); });
    expect(after).toEqual([]);
    await page.evaluate(() => {
      const g = window.moonshine;
      const iso = g.world.mapDef.iso;
      for (const k of Object.keys(iso)) delete iso[k];
      Object.assign(iso, window.savedIso);
      g.view.renderer.sceneCache = null;
    });
    expect(errors).toEqual([]);
  });

  test('a click on the way out drawn past a map\'s edge goes to that exit', async ({ page }) => {
    // The playtest's points (at 1280×960, so halved): the Hundred Steps' flight
    // climbing out of view to Lamp Street, and the Harbor's quay running on
    // toward the Bilge.
    const cases = [
      ['hundred_steps', 6, 1, [[430, 145], [440, 127], [430, 50], [440, 22], [420, 30]], 'lamp_street'],
      ['harbor', 1, 6, [[60, 150], [100, 190], [30, 125]], 'bilge'],
      // The Square's arch to the Steps, behind the lemon tree (a solid tile in front of it).
      ['fountain_square', 12, 3, [[422, 115], [380, 130]], 'hundred_steps', 'piano.slid'],
      // The Goat Path's quay running on east past its corner exit to the Bilge.
      ['goat_path', 10, 41, [[500, 450], [450, 430]], 'bilge'],
    ];
    const errors = [];
    for (const [map, x, y, pts, to, more] of cases) {
      errors.push(...(await boot(page, `?view=iso&map=${map}&x=${x}&y=${y}&flags=act1.moonrise,act2.started${more ? `,${more}` : ''}&seed=3`)));
      await readAll(page);
      await waitIdle(page);
      await waitFor(page, () => window.moonshine.view.renderer.sceneReady(window.moonshine.world) && !window.moonshine.view.loading(), null, 15000);
      const r = await page.evaluate(([pts]) => {
        const g = window.moonshine;
        const w = g.world;
        return pts.map(([sx, sy]) => {
          const k = g.view.pick(w, sx, sy);
          const ex = k.tx != null && w.activeExits().find((e) => k.tx >= e.x && k.tx < e.x + (e.w || 1) && k.ty >= e.y && k.ty < e.y + (e.h || 1));
          return ex ? ex.to : `(${k.tx},${k.ty})`;
        });
      }, [pts]);
      expect(r, `${map}: clicks on the way out`).toEqual(pts.map(() => to));
      // And a click on the open floor by her still goes to that tile.
      const floor = await page.evaluate(() => {
        const g = window.moonshine;
        const w = g.world;
        const p = w.player;
        for (const [dx, dy] of [[1, 1], [0, 1], [1, 0], [-1, 1], [0, 2]]) {
          const tx = p.x + dx;
          const ty = p.y + dy;
          if (!w.map.inBounds(tx, ty) || w.map.solid(tx, ty) || w.isExit(tx, ty)) continue;
          const c = g.view.tileCenter(w, tx, ty);
          const k = g.view.pick(w, c.x, c.y);
          return [[k.tx, k.ty], [tx, ty]];
        }
        return null;
      });
      if (floor) expect(floor[0], `${map}: a floor click near the exit`).toEqual(floor[1]);
    }
    // The last tile before an exit on the edge: a click on its half toward the exit goes through; on its middle, stops there.
    errors.push(...(await boot(page, '?view=iso&map=lamp_street&x=27&y=12&flags=act1.moonrise,act2.started&seed=3')));
    await readAll(page);
    await waitIdle(page);
    await waitFor(page, () => window.moonshine.view.renderer.sceneReady(window.moonshine.world) && !window.moonshine.view.loading(), null, 15000);
    const last = await page.evaluate(() => {
      const g = window.moonshine;
      const w = g.world;
      const c = g.view.tileCenter(w, 27, 14);
      const tap = (x, y) => g.view.towardExit(w, x, y, g.view.pick(w, x, y)); // (as a tap resolves)
      const far = tap(c.x, c.y + 10); // a third of a tile toward the exit at (27, 15)
      const mid = tap(c.x, c.y);
      return { far: [far.tx, far.ty], mid: [mid.tx, mid.ty] };
    });
    expect(last.far).toEqual([27, 15]);
    expect(last.mid).toEqual([27, 14]);
    // Walking: one click high on the Steps' flight takes her to Lamp Street.
    errors.push(...(await boot(page, '?view=iso&map=hundred_steps&x=6&y=1&flags=act1.moonrise,act2.started&seed=3')));
    await readAll(page);
    await waitIdle(page);
    await waitFor(page, () => window.moonshine.view.renderer.sceneReady(window.moonshine.world) && !window.moonshine.view.loading(), null, 15000);
    const p = await page.evaluate(() => window.moonshine.display.toClient(430, 50));
    // The pointer over the way out is a hand, before any click.
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.moonshine.display.canvas.style.cursor)).toBe('pointer');
    await page.mouse.click(p.x, p.y);
    await waitFor(page, () => window.moonshine.snapshot().map === 'lamp_street', null, 15000);
    expect(errors).toEqual([]);
  });

  test('a map\'s iso.footprints moves a hotspot\'s clicks to where the scene draws it', async ({ page }) => {
    const errors = await boot(page, '?view=iso&map=bilge&x=27&y=11&flags=act1.moonrise,act2.started&seed=3');
    await readAll(page);
    await waitIdle(page);
    await waitFor(page, () => window.moonshine.view.renderer.sceneReady(window.moonshine.world) && !window.moonshine.view.loading(), null, 15000);
    const r = await page.evaluate(() => {
      const g = window.moonshine;
      const w = g.world;
      const at = (x, y) => { const c = g.view.tileCenter(w, x, y); const k = g.view.pick(w, c.x, c.y); return k.entity ? k.entity.id : `(${k.tx},${k.ty})`; };
      const sign = w.entity('sign_harbor');
      const iso = w.mapDef.iso;
      const saved = iso.footprints;
      iso.footprints = null; // (the Bilge's own footprints off: the sign's SNES tiles)
      const before = { tip: at(30, 10), own: [sign.x, sign.w] };
      iso.footprints = { sign_harbor: { x: 27 } }; // (its width stays 3)
      const near = (x, y) => (w.interactableAt(x, y) || {}).id || null; // (what she reads after a walk, or by Z)
      const after = { tip: at(30, 10), board: at(27, 10), clickable: g.view.clickable(w, 27, 10), tipNear: near(30, 10), boardNear: near(27, 10) };
      iso.footprints = saved;
      return { before, after };
    });
    expect(r.before.tip).toBe('sign_harbor'); // (its SNES tiles, x 29-31)
    expect(r.after.tip).not.toBe('sign_harbor');
    expect(r.after.board).toBe('sign_harbor');
    expect(r.after.clickable).toBe(true);
    expect(r.after.tipNear).not.toBe('sign_harbor');
    expect(r.after.boardNear).toBe('sign_harbor');
    expect(errors).toEqual([]);
  });

  test('a map\'s front layer draws over the scene, takes no clicks, and Cheryl shows through it', async ({ page }) => {
    const errors = await boot(page, '?view=iso&map=cistern_court&x=8&y=18&seed=3');
    await waitIdle(page);
    await waitFor(page, () => window.moonshine.view.renderer.sceneReady(window.moonshine.world) && !window.moonshine.view.loading(), null, 10000);
    // A lemon tree in front of her (one tile south), as the front layer.
    await page.evaluate(() => {
      const iso = window.moonshine.world.mapDef.iso;
      window.savedFront = iso.front;
      iso.front = (g, kit) => { const l = []; kit.add(l, 'cistern', 'lemon_tree', 8, 19, 0); return l; };
    });
    await waitFor(page, () => !window.moonshine.view.loading());
    const r = await page.evaluate(() => {
      const g = window.moonshine;
      const ren = g.view.renderer;
      const p = g.world.player;
      const ghosts = [];
      const og = ren.drawGhost.bind(ren);
      ren.drawGhost = (ctx, e) => { ghosts.push(e.id || (e.isPlayer ? 'player' : '?')); return og(ctx, e); };
      g.render();
      ren.drawGhost = og;
      const rect = p.isoRect;
      // Her middle: the tree is over it; a click there still reaches her tile.
      const k = g.view.pick(g.world, rect.x + rect.w / 2, rect.y + rect.h * 0.4);
      const tree = ren.frontCache.list[0];
      return { ghosted: ghosts.length > 0, picked: ren.hits.some((h) => h.d === tree), covers: ren.frontCache.layer.covers({ x: rect.x, y: rect.y, w: rect.w, h: Math.round(rect.h * 0.6) }, 0), tile: [k.tx, k.ty] };
    });
    await page.evaluate(() => { window.moonshine.world.mapDef.iso.front = window.savedFront; });
    expect(r.covers).toBe(true);
    expect(r.ghosted).toBe(true);
    expect(r.picked).toBe(false);
    expect(r.tile).not.toEqual([8, 19]); // (not the tree's tile: the click passes through to what's behind)
    expect(errors).toEqual([]);
  });

  test('a click high on a building\'s face reaches the hotspot on its front tile', async ({ page }) => {
    // The Goat Path's shack (4×4): its door is painted on the front row's tile x 3, the window on x 4.
    const errors = await boot(page, '?view=iso&map=goat_path&x=2&y=16&flags=act1.moonrise,act2.started&seed=3');
    await waitIdle(page);
    await waitFor(page, () => { const g = window.moonshine; return g.view.renderer.sceneReady(g.world) && !g.view.loading() && g.view.renderer.hits.some((h) => h.type === 'd' && h.d.f === 'mott_shack'); }, null, 15000);
    const r = await page.evaluate(() => {
      const g = window.moonshine;
      const ren = g.view.renderer;
      const shack = ren.hits.find((h) => h.type === 'd' && h.d.f === 'mott_shack');
      const yF = shack.d.y0 + shack.d.fd - 1;
      // The middle of a front-row tile's south face, on screen.
      const faceX = (x) => (x - yF - 0.5) * 32 + ren.ox - g.world.cam.x;
      // The face's foot: its front edge at the piece's base height (z), on screen.
      const foot = (x) => (x + 0.5 + yF + 1) * 16 - shack.d.z - g.world.cam.y;
      const at = (x) => [12, 24, 36, 48, 60].map((up) => { const k = g.view.pick(g.world, faceX(x), foot(x) - up); return k.entity ? k.entity.id : `(${k.tx},${k.ty})`; });
      return { door: at(3), window: at(4) };
    });
    expect(new Set(r.door)).toEqual(new Set(['shack_door']));
    expect(new Set(r.window)).toEqual(new Set(['shack_window']));
    expect(errors).toEqual([]);
  });

  test('clicks reach a character behind a scene piece, and pass through a piece\'s clear pixels', async ({ page }) => {
    // The Counting Woman on the Hundred Steps, the top step of the flight in front of her.
    const errors = await boot(page, '?view=iso&map=hundred_steps&x=11&y=18&flags=act1.moonrise,act2.started,n.stepsArrived,piano.slid,movers.met&items=guidebook&seed=3');
    await readAll(page);
    await waitIdle(page);
    // The hand-built scene drawn (its art loaded), with her in it.
    await waitFor(page, () => {
      const g = window.moonshine;
      const ren = g.view.renderer;
      return ren.sceneReady(g.world) && ren.hits.some((h) => h.type === 'd' && h.d.layer >= 1) && !!g.world.entity('counting_woman').isoRect;
    }, null, 15000);
    const r = await page.evaluate(() => {
      const g = window.moonshine;
      const w = g.world;
      const ren = g.view.renderer;
      const e = w.entity('counting_woman');
      const rect = e.isoRect;
      // Every point down her figure, lower half included, reaches her.
      const missed = [];
      for (const f of [0.3, 0.5, 0.7, 0.85, 0.95]) {
        const x = rect.x + rect.w / 2;
        const y = Math.round(rect.y + rect.h * f);
        const k = g.view.pick(w, x, y);
        // (Only where her figure has pixels; her outline's gaps aren't her.)
        if (!(k.entity && k.entity.id === 'counting_woman')) missed.push(f);
      }
      return { missed };
    });
    expect(r.missed).toEqual([]);

    // A scene piece takes clicks only on its pixels. The test puts a known
    // piece of its own (the court's lemon tree: a thin trunk under a round
    // canopy) on an open tile near Cheryl, so the probe doesn't depend on the
    // map's dressing or on which frames happen to have been cut.
    const spot = await page.evaluate(() => {
      const g = window.moonshine;
      const w = g.world;
      const ren = g.view.renderer;
      const p = w.player;
      for (const [dx, dy] of [[1, 1], [0, 1], [1, 0], [-1, 1], [1, -1], [0, 2], [2, 0], [2, 2]]) {
        const x = p.x + dx;
        const y = p.y + dy;
        if (!w.map.inBounds(x, y) || w.map.solid(x, y) || w.entities.some((e) => e.occupies(x, y))) continue;
        const s = g.view.tileCenter(w, x, y);
        if (s.x < 120 || s.x > 520 || s.y < 200 || s.y > 420) continue;
        const z = ren.floorZ(w, x + 0.5, y + 0.5);
        w.mapDef.iso.extend = [(api, list, kit) => { kit.add(list, 'cistern', 'lemon_tree', x, y, z); return list; }];
        ren.sceneCache = null;
        return { x, y };
      }
      return null;
    });
    expect(spot, 'an open tile near Cheryl for the test piece').not.toBeNull();
    await waitFor(page, ([x, y]) => window.moonshine.view.renderer.hits.some((h) => h.type === 'd' && h.d.f === 'lemon_tree' && h.d.x0 === x && h.d.y0 === y && h.rect.img.getContext), [spot.x, spot.y], 15000);
    const probe = await page.evaluate(([tx, ty]) => {
      const g = window.moonshine;
      const w = g.world;
      const ren = g.view.renderer;
      const h = ren.hits.find((h) => h.type === 'd' && h.d.f === 'lemon_tree' && h.d.x0 === tx && h.d.y0 === ty);
      const { width: W, height: H } = h.rect.img;
      const data = h.rect.img.getContext('2d').getImageData(0, 0, W, H).data;
      // The first 7×7 patch of the frame (from the top) that's all clear, and
      // the first that's all opaque, in screen px.
      const patch = (want) => {
        for (let y = 4; y < H - 4; y++) {
          for (let x = 4; x < W - 4; x++) {
            let ok = true;
            for (let dy = -3; dy <= 3 && ok; dy++) for (let dx = -3; dx <= 3; dx++) if (!!data[((y + dy) * W + x + dx) * 4 + 3] !== want) { ok = false; break; }
            if (ok) return { x: h.rect.x + x, y: h.rect.y + y };
          }
        }
        return null;
      };
      const clear = patch(false);
      const solid = patch(true);
      const at = (q) => { const k = g.view.pick(w, q.x, q.y); return { tx: k.tx, ty: k.ty, entity: k.entity ? k.entity.id : null }; };
      const out = { clear, solid, onSolid: solid && at(solid), onClear: clear && at(clear) };
      // Without the piece, the clear point picks the same thing.
      delete w.mapDef.iso.extend;
      ren.sceneCache = null;
      g.render();
      out.onClearWithout = clear && at(clear);
      return out;
    }, [spot.x, spot.y]);
    expect(probe.clear, "a clear patch in the piece's frame").not.toBeNull();
    expect(probe.solid, "an opaque patch in the piece's frame").not.toBeNull();
    expect(probe.onSolid, 'a click on its pixels picks its tile').toEqual({ tx: spot.x, ty: spot.y, entity: null });
    expect(probe.onClear, 'a click on its clear pixels passes through').toEqual(probe.onClearWithout);
    // And by mouse, holding the guidebook: the click uses it on her.
    await page.evaluate(() => { window.moonshine.world.control.holding = 'guidebook'; });
    const p = await page.evaluate(() => { const g = window.moonshine; const r = g.world.entity('counting_woman').isoRect; return g.display.toClient(r.x + r.w / 2, r.y + r.h * 0.85); });
    await page.mouse.click(p.x, p.y);
    await waitText(page, 15000);
    expect((await snap(page)).text).toContain("What's this?"); // her answer to the guidebook
    expect(errors).toEqual([]);
  });
});
