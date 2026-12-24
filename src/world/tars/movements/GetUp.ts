import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { randFloat, smoothstep } = MathUtils;

class GetUp {
  isPlaying = false;
  private seconds = 0;
  private secondsToOpen = 0;
  private swingDirection = 1;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.secondsToOpen = randFloat(1, 1.5);
    this.swingDirection = tarsBody.isFaceDown ? 1 : -1;
  }

  update() {
    this.seconds += FIXED_DELTA_IN_SECONDS;
    const openFactor = smoothstep(this.seconds, 0, this.secondsToOpen);

    const [outerLeft, , , outerRight] = tarsBody.columns;
    for (const leg of [outerLeft, outerRight]) {
      const legLength = 2 * leg.halfExtents.y * PIVOT_HEIGHT_FACTORS.shoulder;
      const footDrop = tarsBody.findFootDrop(leg);
      const legSwingInRadians =
        2 * (Math.PI - tarsBody.tiltInRadians) + footDrop / legLength;
      leg.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.shoulder;
      leg.swingInRadians = this.swingDirection * openFactor * legSwingInRadians;
    }
    tarsBody.canRise = openFactor === 1;
    this.isPlaying = tarsBody.tiltInRadians > 0;
  }
}

export const getUp = new GetUp();
