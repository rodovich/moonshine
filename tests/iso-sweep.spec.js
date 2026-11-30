// A screenshot sweep of the isometric view to page through (for the art
// review): every outdoor map of the opening and Act 2, from the tiles Cheryl
// can reach, one shot per camera view at least 96 px from the others, the
// whole frame as a player sees it. Open tests/screenshots/iso-sweep/index.html.
import { test, expect } from './fixtures.js';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { boot, waitFor, readAll, waitIdle } from './helpers.js';

const DIR = 'tests/screenshots/iso-sweep';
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

const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{background:#222;color:#ddd;font:14px sans-serif;margin:16px}a{color:#9cf}figure{display:inline-block;margin:6px}figcaption{text-align:center}img{display:block;width:640px;height:480px;image-rendering:pixelated}</style>
<h1>${title}</h1>${body}`;

test.describe('isometric view: screenshot sweep', () => {
  for (const [map, flags, label] of STATES) {
    const name = label ? `${map} (${label})` : map;
    const stem = `${map}${label ? `-${label}` : ''}`;
    test(`isometric: sweep of ${name}`, async ({ page: p }) => {
      test.setTimeout(180000);
      const errors = await boot(p, `?view=iso&map=${map}&seed=3${flags ? `&flags=${flags}` : ''}`);
      await waitFor(p, () => { const g = window.moonshine; return g.snapshot().scene === 'world' && !g.view.loading(); }, null, 15000);
      await p.waitForTimeout(300);
      // Read through any arrival narration, so no text box covers the shots.
      await readAll(p);
      await waitIdle(p);
      await waitFor(p, () => { const g = window.moonshine; return g.view.renderer.sceneReady(g.world) && !g.view.loading(); }, null, 15000);
      const shots = await p.evaluate(() => window.moonshine.view.sweep(window.moonshine, window.moonshine.world));
      rmSync(`${DIR}/${stem}`, { recursive: true, force: true });
      mkdirSync(`${DIR}/${stem}`, { recursive: true });
      const figs = [];
      for (const [i, s] of shots.entries()) {
        const f = `${String(i + 1).padStart(3, '0')}-at-${s.x},${s.y}.jpg`;
        writeFileSync(`${DIR}/${stem}/${f}`, Buffer.from(s.jpg.split(',')[1], 'base64'));
        figs.push(`<figure><img src="${f}" loading="lazy"><figcaption>${i + 1}: Cheryl at (${s.x}, ${s.y})</figcaption></figure>`);
      }
      writeFileSync(`${DIR}/${stem}/index.html`, page(`${name}: ${shots.length} views`, `<p><a href="../index.html">All maps</a></p>${figs.join('\n')}`));
      // The index of all maps (each test rewrites it with what's there).
      const list = STATES.map(([m, , l]) => { const s = `${m}${l ? `-${l}` : ''}`; return `<li><a href="${s}/index.html">${l ? `${m} (${l})` : m}</a></li>`; });
      writeFileSync(`${DIR}/index.html`, page('Isometric sweep: the opening and Act 2', `<ul>${list.join('')}</ul>`));
      console.log(`${name}: ${shots.length} views in ${DIR}/${stem}/`);
      expect(shots.length).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    });
  }
});
