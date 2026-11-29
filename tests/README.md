# Tests

Playwright tests for the game, run locally (`npm test`, or `npx playwright test`). See docs/decisions.md for why they're set up this way.

## Tiers

**While working (the quick tier, a minute or two):**

```sh
npm run check                 # content and art checks (no browser)
npm run check:keyboard        # every interactable reachable by keyboard
npx playwright test tests/act2.spec.js --project=desktop   # the spec for the part you're changing
```

Add `--project=iso` for the act's isometric pointer playthrough, or `-g "<test name>"` for one test.

**Before merging (the full suite):**

```sh
npx playwright test --project=desktop --project=phone --project=iso
```

The orchestrator merges only on a green full suite, run on the branch merged with current `main`.

## The test clock

Specs import `{ test, expect }` from `./fixtures.js`, not `@playwright/test`. Every page loads the game with `?testclock=1`: the game stops advancing on its own, and the fixture makes waits advance it instead:

- `page.waitForTimeout(ms)` advances `ms` of game time (as fast as the browser can run it),
- `page.waitForFunction(pred, arg, { timeout })` advances the game until `pred` holds, failing after `timeout` ms of game time (and at least a few real seconds, for things outside the game such as image loads),
- a `page.evaluate` that awaits the game (a script run to its end, a fade) has the game stepped for it while it's pending.

Keys and clicks are real browser input; the game reads them on its next tick, as in play. Content timers must be game time too: use `g.after(seconds, fn)`, not `setTimeout`, in content and in tests that change the game.

A test about real time (frame rates, frames sampled on `requestAnimationFrame`, a fast runner clicked where he's drawn) opts out with `test.use({ realtime: true })`, in its own `test.describe` if the rest of the file shouldn't.

The game side is `window.moonshine.test` (`step(n)`, `until(pred, maxTicks, minMs)`), in `game/src/engine/game.js`.

## Projects

| Project | Runs |
|---|---|
| `desktop` | Everything except the phone and isometric specs, including the full keyboard and pointer story playthroughs (the only place they all run). |
| `phone` (Pixel 7) | `mobile.spec.js`: touch, layout, audio unlock. |
| `iso` | `iso.spec.js` and `iso-maps.spec.js` (the isometric view's own tests), plus one pointer playthrough per act in the isometric view. |
| `webkit` | The engine's focused tests in Safari: smoke, features, robustness, and the isometric smoke tests. |
| `iphone` (iPhone 13) | `mobile.spec.js`. |

## Writing tests

- Click by meaning, not SNES pixels, so a test works in both views: `window.moonshine.tileToClient(x, y)`, `window.moonshine.tileScreen(x, y)` (scaled to 256×224; off screen if hidden), and `clickUi(page, name, i)` from `helpers.js`.
- Step with `stepKey(page, dir)` from `helpers.js`: a press toward something on an open tile only turns Cheryl, and `stepKey` presses again.
- Start an act's tests from a debug state (`?map=...&flags=...&items=...`), not by replaying earlier acts.
