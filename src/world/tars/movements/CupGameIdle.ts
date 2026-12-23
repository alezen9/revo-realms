import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { lerp, smoothstep } = MathUtils;

const PLACES = [
  [0, 1, 2, 3],
  [1, 0, 2, 3],
  [1, 0, 3, 2],
  [2, 0, 3, 1],
  [1, 0, 3, 2],
  [1, 0, 2, 3],
  [0, 1, 2, 3],
];
const SWAPS = PLACES.length - 1;
const SECONDS_PER_SWAP = 0.6;
const STEP_ASIDE_IN_METERS = 0.42;

class CupGameIdle {
  isPlaying = false;
  private seconds = 0;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    this.seconds += FIXED_DELTA;
    const swaps = this.seconds / SECONDS_PER_SWAP;
    if (swaps >= SWAPS) return this.stop();

    const swap = Math.floor(swaps);
    const progress = swaps - swap;
    const stepOut = smoothstep(progress, 0, 0.35);
    const across = smoothstep(progress, 0.25, 0.75);
    const stepIn = smoothstep(progress, 0.65, 1);

    const { columns } = tarsBody;
    for (let index = 0; index < columns.length; index++) {
      const { shift, sideOffset } = columns[index];
      const from = columns[PLACES[swap][index]].sideOffset;
      const to = columns[PLACES[swap + 1][index]].sideOffset;
      const side = Math.sign(to - from);
      shift.x = lerp(from, to, across) - sideOffset;
      shift.z = side * (stepOut - stepIn) * STEP_ASIDE_IN_METERS;
    }
  }
}

export const cupGameIdle = new CupGameIdle();
