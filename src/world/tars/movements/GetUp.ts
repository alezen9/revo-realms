import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_SHARES, tarsBody } from "../TarsBody";

const { randFloat, smoothstep } = MathUtils;

class GetUp {
  isPlaying = false;
  private seconds = 0;
  private secondsToRest = 0;
  private secondsToOpen = 0;
  private direction = 1;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.secondsToRest = randFloat(0.3, 0.9);
    this.secondsToOpen = randFloat(1, 1.5);
    this.direction = tarsBody.isFaceDown ? 1 : -1;
  }

  update() {
    this.seconds += FIXED_DELTA;
    const secondsOpening = this.seconds - this.secondsToRest;
    const open = smoothstep(secondsOpening, 0, this.secondsToOpen);
    const legsAngle = 2 * (Math.PI - tarsBody.tiltInRadians);

    const [outerRight, , , outerLeft] = tarsBody.columns;
    for (const leg of [outerRight, outerLeft]) {
      leg.pivotHeightShare = PIVOT_HEIGHT_SHARES.hinge;
      leg.angle = this.direction * open * legsAngle;
    }
    if (open < 1) return;
    tarsBody.hold();
    this.isPlaying = tarsBody.tiltInRadians > 0;
  }
}

export const getUp = new GetUp();
