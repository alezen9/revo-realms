import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { STEP_HEIGHT_IN_METERS, tarsBody } from "../TarsBody";

const { degToRad, smoothstep } = MathUtils;

const SECONDS_PER_STEP = 0.625;
const LARGEST_STEP_IN_RADIANS = degToRad(65);
const LEG_SWING_IN_RADIANS = degToRad(20);

class Turn {
  isPlaying = false;
  private stepProgress = 0;
  private radiansPerStep = 0;
  private standingSide = -1;

  start() {
    const steps = Math.abs(tarsBody.radiansToTarget) / LARGEST_STEP_IN_RADIANS;
    this.radiansPerStep = tarsBody.radiansToTarget / Math.ceil(steps);
    this.isPlaying = true;
    this.stepProgress = 0;
    this.standingSide *= -1;
  }

  update() {
    const lastTurnFactor = smoothstep(this.stepProgress, 0, 1);
    const nextProgress = this.stepProgress + FIXED_DELTA / SECONDS_PER_STEP;
    this.stepProgress = Math.min(nextProgress, 1);
    this.isPlaying = this.stepProgress < 1 && !tarsBody.isSwayingOrFalling;

    const turnFactor = smoothstep(this.stepProgress, 0, 1);
    const turnInRadians = (turnFactor - lastTurnFactor) * this.radiansPerStep;
    const [, , innerRight, outerRight] = tarsBody.columns;
    const footOffsetInMeters =
      (innerRight.sideOffsetInMeters + outerRight.sideOffsetInMeters) / 2;
    tarsBody.turnAroundFoot(
      turnInRadians,
      footOffsetInMeters * this.standingSide,
    );

    const liftFactor = Math.sin(this.stepProgress * Math.PI);
    const swingDirection = -this.standingSide * Math.sign(this.radiansPerStep);
    for (const column of tarsBody.columns) {
      const isStanding = column.sideOffsetInMeters * this.standingSide > 0;
      if (isStanding) continue;
      column.swingInRadians =
        swingDirection * LEG_SWING_IN_RADIANS * liftFactor ** 2;
      column.shift.y = liftFactor * STEP_HEIGHT_IN_METERS;
    }
  }
}

export const turn = new Turn();
