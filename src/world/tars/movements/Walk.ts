import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { STEP_HEIGHT_IN_METERS, tarsBody } from "../TarsBody";
import { tarsPath } from "../TarsPath";

const { clamp, degToRad, lerp, randFloat, smootherstep } = MathUtils;

const HALVES_GAIT = { swingDirections: [1, 1, -1, -1], stepsPerSecond: 1 };
const CRUTCHES_GAIT = {
  swingDirections: [1, -1, -1, 1],
  stepsPerSecond: 1.25,
};
const SHORTEST_CRUTCHES_TRIP_IN_METERS = 12;
const SHORTEST_STEP_IN_METERS = 3;
const LONGEST_STEP_IN_METERS = 3.4;
const LARGEST_TURN_PER_STEP_IN_RADIANS = degToRad(65);
const ACCELERATION_IN_STEPS_PER_SECOND_SQUARED = 1;
const SLOWDOWN_AT_TOP_FACTOR = 0.2;

class Walk {
  isPlaying = false;
  private gait = HALVES_GAIT;
  private leadingDirection = 1;
  private steps = 0;
  private stepsUntilStop = Infinity;
  private stepsPerSecond = 0;
  private stepLengthInMeters = 0;
  private turnPerStepInRadians = 0;

  start() {
    const isTripLong = tarsPath.metersToWalk > SHORTEST_CRUTCHES_TRIP_IN_METERS;
    this.gait = isTripLong ? CRUTCHES_GAIT : HALVES_GAIT;
    this.isPlaying = true;
    this.steps = 0;
    this.stepsUntilStop = Infinity;
    this.stepsPerSecond = 0;
    this.startStep();
  }

  stop() {
    const stepsToBrake =
      this.stepsPerSecond ** 2 / (2 * ACCELERATION_IN_STEPS_PER_SECOND_SQUARED);
    const stepsUntilStop = Math.ceil(this.steps + stepsToBrake);
    this.stepsUntilStop = Math.min(this.stepsUntilStop, stepsUntilStop);
  }

  update() {
    this.takeSteps();

    const swingProgress = (this.steps + 0.5) % 1;
    const bodyFactor = swingProgress - 0.5;
    const standingFootFactor = -bodyFactor;
    const liftedFootFactor =
      lerp(-1, 1, smootherstep(swingProgress, 0, 1)) - bodyFactor;
    const liftFactor = Math.sin(swingProgress * Math.PI) ** 2;
    const liftInMeters =
      liftFactor * this.stepsPerSecond * STEP_HEIGHT_IN_METERS;
    const landingSwing = Math.asin(
      this.stepLengthInMeters / 2 / tarsBody.legLengthInMeters,
    );
    const bodyDropInMeters = (1 - liftFactor) * findFootRise(landingSwing);

    const isLeadingLifted = this.steps % 1 < 0.5;
    const liftedDirection = this.leadingDirection * (isLeadingLifted ? 1 : -1);
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const isLifted = this.gait.swingDirections[index] === liftedDirection;
      const footFactor = isLifted ? liftedFootFactor : standingFootFactor;
      const footInMeters = footFactor * this.stepLengthInMeters;
      column.isStanding = !isLifted;
      column.swingInRadians = -Math.asin(
        footInMeters / tarsBody.legLengthInMeters,
      );
      column.shift.y = bodyDropInMeters - findFootRise(column.swingInRadians);
      if (isLifted) column.shift.y += liftInMeters;
    }
  }

  private startStep() {
    this.leadingDirection *= -1;
    this.stepLengthInMeters = randFloat(
      SHORTEST_STEP_IN_METERS,
      LONGEST_STEP_IN_METERS,
    );
    this.turnPerStepInRadians = clamp(
      tarsBody.radiansToTarget,
      -LARGEST_TURN_PER_STEP_IN_RADIANS,
      LARGEST_TURN_PER_STEP_IN_RADIANS,
    );
  }

  private takeSteps() {
    const stepsLeft = this.stepsUntilStop - this.steps;
    this.stepsPerSecond = Math.min(
      this.stepsPerSecond +
        ACCELERATION_IN_STEPS_PER_SECOND_SQUARED * FIXED_DELTA_IN_SECONDS,
      Math.sqrt(2 * ACCELERATION_IN_STEPS_PER_SECOND_SQUARED * stepsLeft),
      this.gait.stepsPerSecond,
    );
    const paceFactor =
      1 - SLOWDOWN_AT_TOP_FACTOR * Math.cos(this.steps * 2 * Math.PI);
    const progress = this.stepsPerSecond * paceFactor * FIXED_DELTA_IN_SECONDS;
    const stepsDone = Math.floor(this.steps);
    tarsBody.turnBy(this.turnPerStepInRadians * progress);
    this.steps = Math.min(this.steps + progress, this.stepsUntilStop);
    this.isPlaying = this.steps < this.stepsUntilStop;
    if (this.isPlaying && Math.floor(this.steps) > stepsDone) this.startStep();
  }
}

const findFootRise = (swingInRadians: number) => {
  const pivotDrop = tarsBody.legLengthInMeters * (1 - Math.cos(swingInRadians));
  const halfDepth = tarsBody.columns[0].halfExtents.z;
  return pivotDrop - halfDepth * Math.abs(Math.sin(swingInRadians));
};

export const walk = new Walk();
