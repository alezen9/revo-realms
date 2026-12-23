import { MathUtils } from "three";
import type { DebugFolder } from "../../../engine/debug/DebugPanel";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";
import { tarsPath } from "../TarsPath";

const { damp, degToRad, randFloat } = MathUtils;

const HALVES = {
  columnSides: [1, 1, -1, -1],
  swingAngle: degToRad(20),
  stepsPerSecond: 1.6,
};
const CRUTCHES = {
  columnSides: [1, -1, -1, 1],
  swingAngle: degToRad(28),
  stepsPerSecond: 2,
};
const CRUTCHES_TRIP_IN_METERS = 12;
const BRAKING_DISTANCE_IN_METERS = 3;
const LEG_LENGTH_SHARE = 1.6;
const STRIDE_DAMPING_IN_INVERSE_SECONDS = 6;

class Walk {
  isPlaying = false;
  private gait = HALVES;
  private progress = 0;
  private stride = 0;
  private leadingSide = 1;
  private stepSize = 1;

  start() {
    const isTripLong = tarsPath.metersToWalk > CRUTCHES_TRIP_IN_METERS;
    this.gait = isTripLong ? CRUTCHES : HALVES;
    this.isPlaying = true;
    this.progress = 0;
    this.leadingSide *= -1;
    this.stepSize = randFloat(0.9, 1.1);
  }

  update() {
    const { columns, pace, stepHeightInMeters } = tarsBody;
    const { columnSides, swingAngle, stepsPerSecond } = this.gait;
    const paceInSteps = stepsPerSecond * pace;
    this.progress = Math.min(this.progress + paceInSteps * FIXED_DELTA, 1);
    this.isPlaying = this.progress < 1;
    this.updateStride();

    const angle = swingAngle * this.stride * this.stepSize;
    const legLength = columns[0].halfExtents.y * LEG_LENGTH_SHARE;
    tarsBody.targetSpeed = 2 * angle * paceInSteps * legLength;
    tarsBody.turnTowardsTarget();

    const standingSwing = 1 - Math.abs(2 * this.progress - 1);
    const liftedSwing = Math.sin(this.progress * Math.PI);
    const passing = Math.cos(this.progress * Math.PI);
    for (let index = 0; index < columns.length; index++) {
      const side = columnSides[index] * this.leadingSide;
      const lift = Math.max(0, -side * passing);
      const swing = lift > 0 ? liftedSwing : standingSwing;
      columns[index].angle = side * swing * angle;
      columns[index].shift.y = lift * pace * stepHeightInMeters;
    }
  }

  private updateStride() {
    const { metersToTarget, radiansToTarget, isFacingTarget } = tarsBody;
    const isTargetClose = metersToTarget < BRAKING_DISTANCE_IN_METERS;
    tarsBody.isBraking = isTargetClose || !isFacingTarget;
    const fullStride = Math.max(0, Math.cos(radiansToTarget)) ** 2;
    this.stride = damp(
      this.stride,
      tarsPath.hasArrived ? 0 : fullStride,
      STRIDE_DAMPING_IN_INVERSE_SECONDS,
      FIXED_DELTA,
    );
  }

  debug(folder: DebugFolder) {
    folder.addBinding(HALVES, "stepsPerSecond", {
      label: "Halves walk steps per second",
      min: 0.5,
      max: 4,
    });
    folder.addBinding(CRUTCHES, "stepsPerSecond", {
      label: "Crutches walk steps per second",
      min: 0.5,
      max: 4,
    });
  }
}

export const walk = new Walk();
