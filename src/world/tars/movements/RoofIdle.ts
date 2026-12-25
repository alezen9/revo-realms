import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { clamp, degToRad, lerp, randFloat, smoothstep } = MathUtils;

const LIFT_IN_METERS = 2;

class RoofIdle {
  isPlaying = false;
  private isOpening = false;
  private openFactor = 0;
  private openSwingInRadians = 0;
  private secondsToOpen = 0;

  start() {
    this.isPlaying = true;
    this.isOpening = true;
    this.openSwingInRadians = -degToRad(randFloat(78, 88));
    this.secondsToOpen = randFloat(1, 1.5);
  }

  stop() {
    this.isOpening = false;
  }

  update() {
    const change =
      (this.isOpening ? 1 : -1) * (FIXED_DELTA_IN_SECONDS / this.secondsToOpen);
    this.openFactor = clamp(this.openFactor + change, 0, 1);
    this.isPlaying = this.openFactor > 0;
    const swingFactor = smoothstep(this.openFactor, 0.25, 1);
    const liftFactor = Math.sin(this.openFactor * Math.PI);

    const [leftPillar, leftArm, rightArm, rightPillar] = tarsBody.columns;
    const roofRiseInMeters =
      (leftPillar.groundRiseInMeters + rightPillar.groundRiseInMeters) / 2;
    for (const arm of [leftArm, rightArm]) {
      arm.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.shoulder;
      arm.swingInRadians = swingFactor * this.openSwingInRadians;
      arm.shift.y = liftFactor * LIFT_IN_METERS;
      arm.groundRiseInMeters = lerp(
        arm.groundRiseInMeters,
        roofRiseInMeters,
        this.openFactor,
      );
    }
  }
}

export const roofIdle = new RoofIdle();
