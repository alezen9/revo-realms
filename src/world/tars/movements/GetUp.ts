import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { clamp, randFloat, smoothstep } = MathUtils;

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
    const bodyTiltInRadians = tarsBody.tiltInRadians;
    const lyingFactor = Math.sin(bodyTiltInRadians) ** 2;

    const [outerLeft, , , outerRight] = tarsBody.columns;
    for (const leg of [outerLeft, outerRight]) {
      const shoulderHeight =
        2 * leg.halfExtents.y * PIVOT_HEIGHT_FACTORS.shoulder;
      const extraReachWhileLying = lyingFactor * tarsBody.findFootDrop(leg);
      const shoulderToGround =
        shoulderHeight * Math.cos(bodyTiltInRadians) + extraReachWhileLying;
      const legTiltInRadians = Math.acos(
        clamp(shoulderToGround / shoulderHeight, -1, 1),
      );
      const legSwingInRadians =
        2 * Math.PI - bodyTiltInRadians - legTiltInRadians;
      leg.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.shoulder;
      leg.swingInRadians = this.swingDirection * openFactor * legSwingInRadians;
    }
    tarsBody.canRise = openFactor === 1;
    this.isPlaying = tarsBody.tiltInRadians > 0;
  }
}

export const getUp = new GetUp();
