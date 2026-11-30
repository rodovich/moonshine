// The isometric view's frame budget, on every outdoor map of the opening and
// Act 2 (docs/iso.md, "Frame budget"). For each map: render from every
// second walkable tile to find the heaviest views, then at the three heaviest
// let the game run on the real clock (standing, then walking) and time every
// frame's render. Runs in the desktop project and the phone project (Pixel 7
// viewport); the throttled test runs Chromium 4x slower, about a mid-range phone.
import { test, expect } from './fixtures.js';
import { boot, waitFor, readAll, waitIdle } from './helpers.js';

test.use({ realtime: true });

const ACT2 = 'act1.moonrise,act2.started';
const STATES = [
  ['cistern_court', '', 'dusk'],
  ['cistern_court', 'act1.moonrise', 'morning'],
  ['hundred_steps', ACT2, ''],
  ['fountain_square', ACT2, ''],
  ['lamp_street', ACT2, ''],
  ['goat_path', ACT2, ''],
  ['harbor', ACT2, ''],
  ['crown', ACT2, ''],
  ['bilge', ACT2, ''],
];

// A frame at 60 Hz is 16.7 ms. Budgets, for the render (the engine's update
// is well under 1 ms on these maps):
// - full speed: the median frame at the heaviest views within 8 ms (half the
//   frame: 2x margin, room for a slower computer or a busy one), and the
//   99th-percentile frame within 16.7 ms there (of ~240 frames, the slowest
//   two or three may be stalls from other work on the machine);
// - 4x throttled: the median frame at the heaviest views within 16.7 ms.
// Frame times are real time, so other tests sharing the machine add to them
// (only ever add): a map over budget is measured once more and keeps the
// better run.
const BUDGET = { median: 8, p99: 16.7 };
const THROTTLED = { median: 16.7 };

async function survey(page, url) {
  await boot(page, url);
  await waitFor(page, () => { const g = window.moonshine; return g.view.renderer.sceneReady(g.world) && !g.view.loading(); }, null, 30000);
  await page.waitForTimeout(500);
  // Read through any arrival narration: the frames to time are the ones she
  // walks in, not ones under a text box (where she can't walk).
  await readAll(page);
  await waitIdle(page);
  // The heaviest views: one render from every second walkable tile (after
  // one to draw its tiles' caches, as walking there would have).
  return page.evaluate(() => {
    const g = window.moonshine;
    const w = g.world;
    const p = w.player;
    const m = w.map;
    const saved = [p.x, p.y];
    const views = [];
    for (let y = 0; y < m.h; y += 2) {
      for (let x = 0; x < m.w; x += 2) {
        if (m.solid(x, y)) continue;
        p.x = p.fromX = x;
        p.y = p.fromY = y;
        w.snapCamera();
        g.render();
        const t = performance.now();
        g.render();
        views.push({ x, y, ms: performance.now() - t });
      }
    }
    p.x = p.fromX = saved[0];
    p.y = p.fromY = saved[1];
    w.snapCamera();
    views.sort((a, b) => b.ms - a.ms);
    return { tiles: views.length, heaviest: views.slice(0, 3) };
  });
}

// Frame render times (ms) over `seconds` on the real clock, with Cheryl at (x, y).
async function frames(page, x, y, seconds, walk = null) {
  await page.evaluate(([x, y]) => {
    const g = window.moonshine;
    const w = g.world;
    const p = w.player;
    p.x = p.fromX = x;
    p.y = p.fromY = y;
    p.route = null;
    w.snapCamera();
    if (!g.__timed) {
      const render = g.render.bind(g);
      g.__times = [];
      g.render = () => { const t = performance.now(); render(); g.__times.push(performance.now() - t); };
      g.__timed = true;
    }
  }, [x, y]);
  await page.waitForTimeout(250); // settle
  await page.evaluate(() => { window.moonshine.__times.length = 0; });
  if (walk) await page.keyboard.down(walk);
  await page.waitForTimeout(seconds * 1000);
  if (walk) await page.keyboard.up(walk);
  return page.evaluate(() => [...window.moonshine.__times]);
}

const stat = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return { frames: s.length, median: +s[Math.floor(s.length / 2)].toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2), p99: +s[Math.min(s.length - 1, Math.floor(s.length * 0.99))].toFixed(2), worst: +s[s.length - 1].toFixed(2) };
};

async function measure(page, map, flags) {
  const url = `?view=iso&map=${map}&seed=3${flags ? `&flags=${flags}` : ''}`;
  const s = await survey(page, url);
  const times = [];
  for (const v of s.heaviest) times.push(...(await frames(page, v.x, v.y, 1)));
  // Walking from the heaviest view, the camera moving: whichever way is open
  // longest, short of any exit (a map change isn't a frame of this map).
  const h = s.heaviest[0];
  const dir = await page.evaluate(([x, y]) => {
    const w = window.moonshine.world;
    const m = w.map;
    const keys = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    let best = null;
    let bestRun = 1;
    for (const [k, [dx, dy]] of Object.entries(keys)) {
      let run = 0;
      for (let i = 1; i <= 6; i++) {
        const tx = x + dx * i;
        const ty = y + dy * i;
        if (!m.inBounds(tx, ty) || m.solid(tx, ty) || w.isExit(tx, ty)) break;
        run = i;
      }
      if (run > bestRun) { best = { key: k, run }; bestRun = run; }
    }
    return best;
  }, [h.x, h.y]);
  // (Holding the key no longer than the clear run takes: a tile per 12 frames.)
  const walkSeconds = dir ? Math.min(1, (dir.run * 12) / 60 - 0.05) : 0;
  const standing = stat(times);
  const walking = dir ? await frames(page, h.x, h.y, walkSeconds, dir.key) : [];
  times.push(...walking);
  return { survey: s, real: stat(times), standing, walking: walking.length ? stat(walking) : null };
}

test.describe('isometric frame budget', () => {
  for (const [map, flags, label] of STATES) {
    const name = label ? `${map} (${label})` : map;
    test(`isometric frame budget: ${name}`, async ({ page }, info) => {
      test.setTimeout(120000);
      const over = (m) => m.real.median >= BUDGET.median || m.real.p99 >= BUDGET.p99;
      let r = await measure(page, map, flags);
      if (over(r)) {
        const again = await measure(page, map, flags);
        console.log(`[perf-iso ${info.project.name}] ${name}: over budget (${JSON.stringify(r.real)}); measured again`);
        if (!over(again) || again.real.p99 < r.real.p99) r = again;
      }
      const h = r.survey.heaviest.map((v) => `(${v.x},${v.y}) ${v.ms.toFixed(1)}ms`).join(' ');
      console.log(`[perf-iso ${info.project.name}] ${name}: ${JSON.stringify(r.real)} (standing worst ${r.standing.worst}, walking worst ${r.walking?.worst}); heaviest of ${r.survey.tiles} views: ${h}`);
      expect(r.real.median, `${name}: median frame at its heaviest views`).toBeLessThan(BUDGET.median);
      expect(r.real.p99, `${name}: 99th-percentile frame at its heaviest views`).toBeLessThan(BUDGET.p99);
    });
  }

  test('isometric frame budget on a slow CPU (Chromium throttled 4x)', async ({ page, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'CPU throttling needs Chromium');
    test.skip(info.project.name !== 'phone', 'the phone project runs it (a phone-sized screen)');
    test.setTimeout(400000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const over = [];
    for (const [map, flags, label] of STATES) {
      const name = label ? `${map} (${label})` : map;
      let r = await measure(page, map, flags);
      // Other tests share the machine, and under throttling their load adds
      // straight to our frame times; so a map over budget is measured again
      // and keeps the lower median (outside load only ever adds time).
      if (r.real.median >= THROTTLED.median) {
        const again = await measure(page, map, flags);
        if (again.real.median < r.real.median) r = again;
      }
      console.log(`[perf-iso ${info.project.name} 4x] ${name}: ${JSON.stringify(r.real)} (standing worst ${r.standing.worst}, walking worst ${r.walking?.worst})`);
      if (r.real.median >= THROTTLED.median) over.push(`${name} ${r.real.median}ms`);
    }
    expect(over, 'maps over the throttled budget (median frame at the heaviest views)').toEqual([]);
  });
});
