import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { clamp, degToRad, randFloat, smoothstep } = MathUtils;

const SECONDS_TO_SIT_DOWN = 1.2;
const LIFT_IN_METERS = 0.6;
const BREATH_SWING_IN_RADIANS = degToRad(1.2);

class SitIdle {
  isPlaying = false;
  private isSittingDown = false;
  private seatedFactor = 0;
  private seconds = 0;
  private seatedSwingInRadians = 0;
  private secondsPerBreath = 0;

  start() {
    this.isPlaying = true;
    this.isSittingDown = true;
    this.seconds = 0;
    this.seatedSwingInRadians = degToRad(randFloat(35, 43));
    this.secondsPerBreath = randFloat(3, 4.5);
  }

  stop() {
    this.isSittingDown = false;
  }

  update() {
    const change =
      (this.isSittingDown ? 1 : -1) *
      (FIXED_DELTA_IN_SECONDS / SECONDS_TO_SIT_DOWN);
    this.seatedFactor = clamp(this.seatedFactor + change, 0, 1);
    this.isPlaying = this.seatedFactor > 0;
    this.seconds += FIXED_DELTA_IN_SECONDS;

    const breaths = this.seconds / this.secondsPerBreath;
    const breathFactor = Math.sin(breaths * 2 * Math.PI);
    const largestSwingInRadians =
      this.seatedSwingInRadians + breathFactor * BREATH_SWING_IN_RADIANS;
    const swingFactor = smoothstep(this.seatedFactor, 0, 1);
    const swingInRadians = swingFactor * largestSwingInRadians;
    const liftFactor = Math.sin(this.seatedFactor * Math.PI);

    const [outerLeft, innerLeft, innerRight, outerRight] = tarsBody.columns;
    for (const column of [innerLeft, innerRight]) {
      column.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.feet;
      column.swingInRadians = -swingInRadians;
    }
    const columnHeight = 2 * innerLeft.halfExtents.y;
    const shoulderHeight = columnHeight * PIVOT_HEIGHT_FACTORS.shoulder;
    for (const column of [outerLeft, outerRight]) {
      column.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.shoulder;
      column.swingInRadians = swingInRadians;
      column.shift.y =
        liftFactor * LIFT_IN_METERS -
        shoulderHeight * (1 - Math.cos(swingInRadians));
      column.shift.z = -shoulderHeight * Math.sin(swingInRadians);
    }
  }
}

export const sitIdle = new SitIdle();
