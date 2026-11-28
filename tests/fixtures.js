// The test clock. Specs import { test, expect } from here instead of
// '@playwright/test'. Every page loads the game with ?testclock=1, so it
// advances only when a test steps it, and two page methods change meaning:
//   page.waitForTimeout(ms)     advances the game ms of game time (fast)
//   page.waitForFunction(pred)  advances the game until pred holds, within
//                               its timeout in game time (and at least a
//                               little real time, for image loads)
// Nothing else changes: keys and clicks are real browser input, and the
// game reads them on its next tick, as in play.
//
// A test about real time (frame rates, audio starting) opts out with
// test.use({ realtime: true }).
import { test as base, expect } from '@playwright/test';

const TICK = 1000 / 60;

function withClock(url) {
  if (typeof url !== 'string' || url.includes('testclock=')) return url;
  const [path, hash = ''] = url.split('#');
  const sep = path.includes('?') ? '&' : '?';
  // Only the game's own pages (not, say, /dev pages).
  if (!/^\/?(\?|$)/.test(path.replace(/^https?:\/\/[^/]+/, ''))) return url;
  return `${path}${sep}testclock=1${hash ? `#${hash}` : ''}`;
}

function useClock(page) {
  const evaluate = page.evaluate.bind(page);
  const hasClock = () => evaluate(() => !!(window.moonshine && window.moonshine.test && window.moonshine.test.clock)).catch(() => false);
  // An evaluate that awaits the game (a script run to its end, a fade) gets
  // the game stepped for it while it's pending, as real time would.
  page.evaluate = async (fn, arg) => {
    const p = evaluate(fn, arg);
    let settled = false;
    p.then(() => { settled = true; }, () => { settled = true; });
    // A plain read finishes well within this; only one that waits on the
    // game is still pending after it (and stepping a plain read would let
    // time pass that the test didn't ask for).
    for (let i = 0; i < 8 && !settled; i++) await new Promise((r) => setTimeout(r, 5));
    while (!settled) {
      const stepped = await evaluate(() => (window.moonshine && window.moonshine.test ? window.moonshine.test.step(6) : null)).catch(() => null);
      if (stepped == null) await new Promise((r) => setTimeout(r, 10));
    }
    return p;
  };
  const goto = page.goto.bind(page);
  const wait = page.waitForTimeout.bind(page);
  const waitFn = page.waitForFunction.bind(page);
  page.goto = (url, opts) => goto(withClock(url), opts);
  page.waitForTimeout = async (ms) => {
    if (!(await hasClock())) return wait(ms);
    await evaluate((n) => window.moonshine.test.step(n), Math.max(1, Math.round(ms / TICK)));
  };
  page.waitForFunction = async (pred, arg, opts = {}) => {
    const timeout = opts.timeout ?? 30000;
    if (!(await hasClock())) return waitFn(pred, arg, opts);
    const src = typeof pred === 'function' ? pred.toString() : `() => (${pred})`;
    const ok = await evaluate(([src, arg, maxTicks, minMs]) => {
      // eslint-disable-next-line no-new-func
      const fn = new Function(`return (${src});`)();
      return window.moonshine.test.until(() => fn(arg), maxTicks, minMs);
    }, [src, arg, Math.ceil(timeout / TICK), Math.min(timeout, 3000)]);
    if (!ok) {
      const state = await evaluate(() => { const s = window.moonshine.snapshot(); delete s.entities; delete s.flags; delete s.looks; return JSON.stringify(s); }).catch(() => '?');
      const err = new Error(`page.waitForFunction: Timeout ${timeout}ms of game time exceeded waiting for ${src.slice(0, 160)}; game: ${state}`);
      err.name = 'TimeoutError';
      throw err;
    }
    return true;
  };
}

export const test = base.extend({
  // TEST_REALTIME=1 runs everything on the real clock (to compare, or debug).
  realtime: [!!process.env.TEST_REALTIME, { option: true }],
  page: async ({ page, realtime }, use) => {
    if (!realtime) useClock(page);
    await use(page);
  },
});

export { expect };
