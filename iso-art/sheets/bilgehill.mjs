// The Bilge's west backdrop: the foot of the Goat Path's cliff and the sea round it, the same
// hillside as the Goat Path's own (models/goatpath.mjs, variant 'bilge': the ground on the
// Bilge's own tiles let down so the cliff's foot shows its faces down to the quays and canal),
// seen from the Bilge, whose tile (x, y) is the Goat Path's (x + 15, y + 28). A still sea is
// rendered with it, so nothing needs to go under it.
//   w_<i>_<j> ... the ground and sea west of the Bilge (its x < 0) in 128 px screen chunk (i, j)
//                 (from the Bilge's world origin), anchored at the Bilge's tile (-60, -60), z 0
//   bq_<i>_<j> .. the quay's stone under the town's paving the backdrop lays on rows 11-13
//                 (x -6..-1), anchored at tile (-61, -61)
// The chunk list is bilge-iso.js's BILGE_WEST_CHUNKS.

import { render } from '../lib/render.mjs';
import { toImage, trim } from '../lib/post.mjs';
import { BILGE_WEST_CHUNKS, GOAT_OFFSET } from '../../game/src/content/act2/bilge-iso.js';

const CH = 128, SS = 2;
const [OX, OY] = GOAT_OFFSET;
const DSX = (OX - OY) * 32, DSY = (OX + OY) * 16; // the Bilge's screen origin in the Goat Path's
const anchor = (x, y) => [(x - y) * 32, (x + y + 1) * 16];

function cut(fr, img, name, keep, at) {
  const data = new Uint8Array(img.data.length);
  for (let i = 0; i < fr.w * fr.h; i++) if (img.data[i * 4 + 3] && keep(fr.px[i].tag)) data.set(img.data.subarray(i * 4, i * 4 + 4), i * 4);
  return { name, img: trim({ w: fr.w, h: fr.h, ax: fr.ax + DSX + at[0], ay: fr.ay + DSY + at[1], data }), fp: [1, 1], h: 0 };
}
// West of the Bilge: the Goat Path's tiles with x < 15 (and the cave's mouth).
const west = (t) => {
  if (t === 'C') return true;
  if (!t || t === 'S' || t === 'Q') return false;
  return Number(t.split(',')[0]) < OX;
};

export default {
  name: 'bilgehill',
  frames: () => BILGE_WEST_CHUNKS.map((n) => {
    const [i, j] = n.split('_').map(Number);
    return {
      name: `chunk_${n}`,
      async render() {
        const { hillside } = await import('../models/goatpath.mjs');
        const fr = render(hillside({ variant: 'bilge', quayOpen: true, sea: true }), { ss: SS, rect: [i * CH + DSX, j * CH + DSY, CH, CH], shadowMaxT: 8 });
        const img = toImage(fr);
        return [
          cut(fr, img, `w_${n}`, west, anchor(-60, -60)),
          cut(fr, img, `bq_${n}`, (t) => t === 'Q', anchor(-61, -61)),
        ];
      },
    };
  }),
};
