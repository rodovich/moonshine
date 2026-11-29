// No black in the isometric view: on every outdoor map of the opening and
// Act 2, from every tile Cheryl can reach, the whole 640×480 frame is drawn.
// The scene is rendered twice with two different void colors; any pixel that
// differs is one that nothing (or something see-through) covers. A failing
// map's worst views go to tests/screenshots/iso-void/ with the void in magenta
// and the sky in green. A second test per map fails on sky below a street.
//
// VOID_MAPS=harbor,goat_path runs just those maps. VOID_REPORT=1 reports
// without failing (for the builders' progress). The console log lists, per
// map, the camera positions that show the void (the tiles that give each,
// and where on screen it is), worst first, then the four least.
import { test, expect } from './fixtures.js';
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { boot, waitFor } from './helpers.js';

const DIR = 'tests/screenshots/iso-void';
const ACT2 = 'act1.moonrise,act2.started';
// [map, flags, label]: each outdoor map in the states it's seen in.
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
// Pixels a view may leave uncovered.
const ALLOWED = 0;
// Maps (or `map (label)`) the builders are still filling: expected to fail
// until then, so the tier stays green. When yours passes, Playwright reports
// it as "expected to fail, but passed": take it off this list.
const PENDING = new Set([
  'goat_path', // the art task's rebuild (Act 2's other outdoor maps are filled)
]);

// The sky below a street (the art review, 2026-11-29: sky showing under the
// lower roof bands and the quay reads as holes in the island): a sky pixel
// with a walkable floor higher up the screen in its column. Maps still
// being closed, as for PENDING.
const SKY_ALLOWED = 0;
const SKY_PENDING = new Set(['hundred_steps', 'fountain_square', 'lamp_street', 'harbor', 'crown', 'bilge']);

const only = process.env.VOID_MAPS ? process.env.VOID_MAPS.split(',') : null;

// One survey per map state, shared by its two tests (they run in order in one worker).
const surveys = new Map();
async function survey(page, map, flags, label) {
  const name = label ? `${map} (${label})` : map;
  if (surveys.has(name)) return surveys.get(name);
  const errors = await boot(page, `?view=iso&map=${map}&seed=3${flags ? `&flags=${flags}` : ''}`);
  await waitFor(page, () => { const g = window.moonshine; return g.snapshot().scene === 'world' && !g.view.loading(); }, null, 15000);
  // Let any arrival script settle, then let the scene's art load.
  await page.waitForTimeout(300);
  await waitFor(page, () => { const g = window.moonshine; const r = g.view.renderer; return (!g.world.mapDef.iso?.scene || r.sceneReady(g.world)) && !g.view.loading(); }, null, 15000);
  const r = await page.evaluate(() => window.moonshine.view.voidSurvey(window.moonshine.world));
  r.errors = errors;
  mkdirSync(DIR, { recursive: true });
  const file = `${DIR}/${map}${label ? `-${label}` : ''}`;
  for (const f of readdirSync(DIR)) if (f.startsWith(`${map}${label ? `-${label}` : ''}-`)) rmSync(`${DIR}/${f}`);
  for (const [i, v] of r.worst.entries()) writeFileSync(`${file}-${i + 1}-at-${v.x},${v.y}-${v.uncovered}px-void-${v.skyLow}px-sky.png`, Buffer.from(v.png.split(',')[1], 'base64'));
  surveys.set(name, r);
  return r;
}

// The views where `count` is over `allowed`, logged worst first.
function report(name, r, what, count, box, allowed) {
  const bad = r.views.filter((v) => v[count] > allowed).sort((u, v) => v[count] - u[count]);
  const lines = bad.map((v) => `  from (${v.tiles.join(' ')}): ${v[count]} px in x ${v[box][0]}-${v[box][2]}, y ${v[box][1]}-${v[box][3]}`);
  const shown = lines.length > 12 ? [...lines.slice(0, 8), `  ...${lines.length - 12} more, then the least:`, ...lines.slice(-4)] : lines;
  console.log(`${name}: ${r.views.length} camera positions from ${r.tiles} tiles; ${bad.length} show ${what}${shown.map((l) => `\n${l}`).join('')}`);
  return bad;
}

test.describe('isometric view: no black', () => {
  for (const [map, flags, label] of STATES) {
    if (only && !only.includes(map)) continue;
    const name = label ? `${map} (${label})` : map;
    test(`isometric: ${name} is drawn edge to edge from every reachable tile`, async ({ page }) => {
      test.setTimeout(120000);
      test.fail(PENDING.has(name) && !process.env.VOID_REPORT, 'still being filled (PENDING)');
      const r = await survey(page, map, flags, label);
      const bad = report(name, r, 'the void', 'uncovered', 'box', ALLOWED);
      expect(r.errors).toEqual([]);
      if (!process.env.VOID_REPORT) expect(bad.length, `${name}: views that show the void (see ${DIR}/)`).toBe(0);
    });
    test(`isometric: ${name} shows no sky below its streets`, async ({ page }) => {
      test.setTimeout(120000);
      test.fail(SKY_PENDING.has(name) && !process.env.VOID_REPORT, 'still being closed (SKY_PENDING)');
      const r = await survey(page, map, flags, label);
      const bad = report(name, r, 'sky below a street', 'skyLow', 'skyBox', SKY_ALLOWED);
      if (!process.env.VOID_REPORT) expect(bad.length, `${name}: views with sky below a street (see ${DIR}/, the sky in green)`).toBe(0);
    });
  }
});
