// Nothing floats in the isometric view: on every outdoor map of the opening
// and Act 2, every visible lower edge of a scene or backdrop piece meets the
// ground, or a foundation, wall, or rock under it reaching down to the ground
// in front; and no two big pieces pass through each other. (The client: "i'd
// consider the floating city the same class of graphical glitch as the black
// void.") The rule is in game/src/engine/iso/support.js. A failing map's views
// with the most failures go to tests/screenshots/iso-support/, each hanging
// edge in magenta with the gap below it shaded down to the ground in front.
//
// VOID_MAPS=harbor,goat_path runs just those maps; VOID_REPORT=1 reports
// without failing.
import { test, expect } from './fixtures.js';
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { boot, waitFor } from './helpers.js';

const DIR = 'tests/screenshots/iso-support';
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
// Maps (or `map (label)`) still being shored up: expected to fail until
// then, so the tier stays green. When yours passes, Playwright reports it as
// "expected to fail, but passed": take it off this list.
const PENDING = new Set([
  'cistern_court (dusk)', 'cistern_court (morning)', // the opening's builder
  'hundred_steps', 'lamp_street', 'harbor', 'crown', 'bilge', // Act 2's builder
]);

const only = process.env.VOID_MAPS ? process.env.VOID_MAPS.split(',') : null;

test.describe('isometric view: nothing floats', () => {
  for (const [map, flags, label] of STATES) {
    if (only && !only.includes(map)) continue;
    const name = label ? `${map} (${label})` : map;
    test(`isometric: ${name} stands on the ground`, async ({ page }) => {
      test.setTimeout(120000);
      test.fail(PENDING.has(name) && !process.env.VOID_REPORT, 'still being shored up (PENDING)');
      const errors = await boot(page, `?view=iso&map=${map}&seed=3${flags ? `&flags=${flags}` : ''}`);
      await waitFor(page, () => { const g = window.moonshine; return g.snapshot().scene === 'world' && !g.view.loading(); }, null, 15000);
      await page.waitForTimeout(300);
      await waitFor(page, () => { const g = window.moonshine; return g.view.renderer.sceneReady(g.world) && !g.view.loading(); }, null, 15000);
      // (Once to load the backdrop's art, then the survey.)
      await page.evaluate(() => window.moonshine.view.supportSurvey(window.moonshine.world, { shots: 0 }));
      await waitFor(page, () => !window.moonshine.view.loading(), null, 15000);
      const r = await page.evaluate(() => window.moonshine.view.supportSurvey(window.moonshine.world));
      mkdirSync(DIR, { recursive: true });
      const stem = `${map}${label ? `-${label}` : ''}`;
      for (const f of readdirSync(DIR)) if (f.startsWith(`${stem}-`)) rmSync(`${DIR}/${f}`);
      for (const [i, s] of r.shots.entries()) writeFileSync(`${DIR}/${stem}-${i + 1}-at-${s.x},${s.y}-${s.count}.png`, Buffer.from(s.png.split(',')[1], 'base64'));
      // By piece: how many hanging edges, and where.
      const by = new Map();
      for (const f of r.failures) {
        const k = `${f.kind === 'intersect' ? `${f.piece} through ${f.other}` : f.piece}${f.backdrop ? ' (backdrop)' : ''}`;
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(f.kind === 'intersect' ? `(${f.cell}) z${f.zs.join('/')}` :`(${f.cell})${f.side} z${f.z}->${Math.round(f.ground)}`);
      }
      const lines = [...by.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, v]) => `  ${k}: ${v.length} ${v.slice(0, 6).join(' ')}${v.length > 6 ? ' ...' : ''}`);
      console.log(`${name}: ${r.pieces} pieces; ${r.failures.length} visible lower edges hang (or pieces intersect)${lines.length ? `\n${lines.slice(0, 15).join('\n')}${lines.length > 15 ? `\n  ...and ${lines.length - 15} more pieces` : ''}` : ''}`);
      expect(errors).toEqual([]);
      if (!process.env.VOID_REPORT) expect(r.failures.length, `${name}: hanging edges (see ${DIR}/)`).toBe(0);
    });
  }
});
