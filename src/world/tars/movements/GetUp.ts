import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { randFloat, smoothstep } = MathUtils;

class GetUp {
  isPlaying = false;
  private seconds = 0;
  private secondsToRest = 0;
  private secondsToOpen = 0;
  private swingDirection = 1;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.secondsToRest = randFloat(0.3, 0.9);
    this.secondsToOpen = randFloat(1, 1.5);
    this.swingDirection = tarsBody.isFaceDown ? 1 : -1;
  }

  update() {
    this.seconds += FIXED_DELTA;
    const secondsOpening = this.seconds - this.secondsToRest;
    const openFactor = smoothstep(secondsOpening, 0, this.secondsToOpen);
    const legSwingInRadians = 2 * (Math.PI - tarsBody.tiltInRadians);

    const [outerLeft, , , outerRight] = tarsBody.columns;
    for (const leg of [outerLeft, outerRight]) {
      leg.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.shoulder;
      leg.swingInRadians = this.swingDirection * openFactor * legSwingInRadians;
    }
    if (openFactor < 1) return;
    tarsBody.takeFromRapier();
    this.isPlaying = tarsBody.tiltInRadians > 0;
  }
}

export const getUp = new GetUp();
