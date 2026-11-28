// The piano in Act 2, under the SNES sheet's name (art/act2_objects.js `piano`), for the
// piano entity: wedged in the arch at the foot of the Hundred Steps (piano_front, its keys
// showing), sliding (piano_slide, tipped forward), its back end in the arch on Fountain
// Square (piano_back), and standing level against the Fountain (piano_level). 2×2, from the
// court's piano model (models/props.mjs).
import { frame, POST } from '../lib/jobs.mjs';
import { piano } from '../models/props.mjs';

const PI = Math.PI;
const prop = (name, build) => frame(name, build, { post: POST.prop, shadow: true, fp: [2, 2], h: 56 });

export default {
  name: 'piano',
  frames: () => [
    prop('piano_front', () => piano({ angle: 0.3, tilt: 0.06 })),
    prop('piano_slide', () => piano({ angle: 0.15, tilt: 0.22 })),
    prop('piano_back', () => piano({ angle: PI + 0.3, tilt: 0.06 })),
    prop('piano_level', () => piano({ angle: 0.1, tilt: 0 })),
  ],
};
