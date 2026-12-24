import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import {
  PIVOT_HEIGHT_FACTORS,
  STEP_HEIGHT_IN_METERS,
  tarsBody,
} from "../TarsBody";
import { tarsPath } from "../TarsPath";

const { damp, degToRad, randFloat } = MathUtils;

const HALVES_GAIT = {
  swingDirections: [1, 1, -1, -1],
  swingInRadians: degToRad(20),
  stepsPerSecond: 1.6,
};
const CRUTCHES_GAIT = {
  swingDirections: [1, -1, -1, 1],
  swingInRadians: degToRad(28),
  stepsPerSecond: 2,
};
const SHORTEST_CRUTCHES_TRIP_IN_METERS = 12;
const SLOWDOWN_DISTANCE_IN_METERS = 3;
const STRIDE_DAMPING_IN_INVERSE_SECONDS = 6;

class Walk {
  isPlaying = false;
  private gait = HALVES_GAIT;
  private stepProgress = 0;
  private stepSizeFactor = 1;
  private strideFactor = 0;
  private leadingDirection = 1;

  start() {
    const isTripLong = tarsPath.metersToWalk > SHORTEST_CRUTCHES_TRIP_IN_METERS;
    this.gait = isTripLong ? CRUTCHES_GAIT : HALVES_GAIT;
    this.isPlaying = true;
    this.stepProgress = 0;
    this.stepSizeFactor = randFloat(0.9, 1.1);
    this.leadingDirection *= -1;
  }

  update() {
    const stepsPerSecond = this.gait.stepsPerSecond * tarsBody.paceFactor;
    const nextProgress = this.stepProgress + stepsPerSecond * FIXED_DELTA;
    this.stepProgress = Math.min(nextProgress, 1);
    this.isPlaying = this.stepProgress < 1 && !tarsBody.isSwayingOrFalling;
    this.updateStride();

    const swingInRadians =
      this.gait.swingInRadians * this.strideFactor * this.stepSizeFactor;
    const columnHeight = 2 * tarsBody.columns[0].halfExtents.y;
    const legLength = columnHeight * PIVOT_HEIGHT_FACTORS.hip;
    const stepLength = 2 * swingInRadians * legLength;
    tarsBody.targetSpeedInMetersPerSecond = stepLength * stepsPerSecond;
    tarsBody.turnTowardsTarget();

    const standingSwingFactor = 1 - Math.abs(2 * this.stepProgress - 1);
    const liftedSwingFactor = Math.sin(this.stepProgress * Math.PI);
    const leadingLiftFactor = Math.cos(this.stepProgress * Math.PI);
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const direction =
        this.gait.swingDirections[index] * this.leadingDirection;
      const liftFactor = Math.max(0, -direction * leadingLiftFactor);
      const swingFactor =
        liftFactor > 0 ? liftedSwingFactor : standingSwingFactor;
      column.swingInRadians = direction * swingFactor * swingInRadians;
      column.shift.y = liftFactor * tarsBody.paceFactor * STEP_HEIGHT_IN_METERS;
    }
  }

  private updateStride() {
    const isTargetClose = tarsBody.metersToTarget < SLOWDOWN_DISTANCE_IN_METERS;
    tarsBody.shouldSlowDown = isTargetClose || !tarsBody.isFacingTarget;
    const facingFactor = Math.max(0, Math.cos(tarsBody.radiansToTarget)) ** 2;
    this.strideFactor = damp(
      this.strideFactor,
      tarsPath.hasArrived ? 0 : facingFactor,
      STRIDE_DAMPING_IN_INVERSE_SECONDS,
      FIXED_DELTA,
    );
  }
}

export const walk = new Walk();
