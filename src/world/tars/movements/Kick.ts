import { MathUtils, Vector3 } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { UP } from "../../axes";
import { GOALS } from "../../landmarks/footballPitch/FootballPitch";
import { player } from "../../player/Player";
import { playerConfig } from "../../player/playerConfig";
import { tarsBody, type TarsColumn } from "../TarsBody";
import { run } from "./Walk";

const { clamp, degToRad, lerp, randFloat, smoothstep } = MathUtils;

const RUN_UP_IN_METERS = 4.4;
const STRIKE_DISTANCE_IN_METERS = 2;
const BACKWARD_SWING_IN_RADIANS = degToRad(34);
const FORWARD_SWING_IN_RADIANS = -degToRad(54);
const SECONDS_TO_SWING_FORWARD = 0.3;
const SECONDS_UNTIL_LOWERING = 0.5;
const SECONDS_UNTIL_LOWERED = 1.3;
const LARGEST_BALL_SHIFT_IN_METERS = 1;
const LARGEST_AIM_ERROR_IN_RADIANS = degToRad(14);
const SHORTEST_SHOT_IN_METERS = 12;
const LONGEST_SHOT_IN_METERS = 25;

class Kick {
  isPlaying = false;
  private legs: TarsColumn[] = [];
  private seconds = 0;
  private secondsToSwingBack = 0;
  private hasStruck = false;
  private readonly ballPosition = new Vector3();
  private readonly goalPosition = new Vector3();
  private readonly startPosition = new Vector3();
  private readonly strikePosition = new Vector3();
  private readonly sideDirection = new Vector3();
  private readonly shotVelocity = new Vector3();

  private get isBallInPlace() {
    const shiftInMeters = this.ballPosition.distanceTo(player.physicsPosition);
    return shiftInMeters < LARGEST_BALL_SHIFT_IN_METERS;
  }

  findStartPosition() {
    const metersBehindBall = STRIKE_DISTANCE_IN_METERS + RUN_UP_IN_METERS;
    placeBehindBall(this.startPosition, findGoalPosition(), metersBehindBall);
    return this.startPosition;
  }

  start() {
    const isLeftKick = Math.random() < 0.5;
    this.legs = isLeftKick
      ? tarsBody.columns.slice(0, 2)
      : tarsBody.columns.slice(2);
    this.isPlaying = true;
    this.seconds = 0;
    this.secondsToSwingBack = randFloat(0.4, 0.9);
    this.hasStruck = false;
    this.ballPosition.copy(player.physicsPosition);
    this.goalPosition.copy(findGoalPosition());

    const [firstLeg, secondLeg] = this.legs;
    const legsOffsetInMeters =
      (firstLeg.sideOffsetInMeters + secondLeg.sideOffsetInMeters) / 2;
    placeBehindBall(
      this.strikePosition,
      this.goalPosition,
      STRIKE_DISTANCE_IN_METERS,
    );
    this.sideDirection.subVectors(this.goalPosition, this.strikePosition);
    this.sideDirection.crossVectors(UP, this.sideDirection).normalize();
    this.strikePosition.addScaledVector(
      this.sideDirection,
      -legsOffsetInMeters,
    );
    tarsBody.setTarget(this.strikePosition);
    run.start();
  }

  update() {
    if (run.isPlaying) this.runUp();
    else this.swingLegs();
  }

  private runUp() {
    tarsBody.setTarget(this.strikePosition);
    run.update();
    this.isPlaying = run.isPlaying || this.isBallInPlace;
  }

  private swingLegs() {
    this.seconds += FIXED_DELTA_IN_SECONDS;
    const backwardFactor = smoothstep(this.seconds, 0, this.secondsToSwingBack);
    const secondsForward = this.seconds - this.secondsToSwingBack;
    const forwardFactor = smoothstep(
      secondsForward,
      0,
      SECONDS_TO_SWING_FORWARD,
    );
    const loweredFactor = smoothstep(
      secondsForward,
      SECONDS_UNTIL_LOWERING,
      SECONDS_UNTIL_LOWERED,
    );
    this.isPlaying = loweredFactor < 1;

    const raisedSwingInRadians = lerp(
      backwardFactor * BACKWARD_SWING_IN_RADIANS,
      FORWARD_SWING_IN_RADIANS,
      forwardFactor,
    );
    for (const leg of this.legs)
      leg.swingInRadians = lerp(raisedSwingInRadians, 0, loweredFactor);

    const areLegsAtBall = forwardFactor > 0.5;
    if (areLegsAtBall && this.isBallInPlace && !this.hasStruck) this.strike();
  }

  private strike() {
    this.hasStruck = true;
    const metersToGoal = this.ballPosition.distanceTo(this.goalPosition);
    const shotInMeters = clamp(
      metersToGoal * randFloat(0.95, 1.5),
      SHORTEST_SHOT_IN_METERS,
      LONGEST_SHOT_IN_METERS,
    );
    const aimErrorInRadians = randFloat(
      -LARGEST_AIM_ERROR_IN_RADIANS,
      LARGEST_AIM_ERROR_IN_RADIANS,
    );
    const isLifted = Math.random() < 0.5;
    this.shotVelocity.subVectors(this.goalPosition, this.ballPosition).setY(0);
    this.shotVelocity.setLength(
      shotInMeters * playerConfig.HORIZONTAL_DAMPING_IN_INVERSE_SECONDS,
    );
    this.shotVelocity.applyAxisAngle(UP, aimErrorInRadians);
    this.shotVelocity.y = isLifted ? randFloat(3, 6) : 0;
    player.kick(this.shotVelocity);
  }
}

const findGoalPosition = () => {
  let goalPosition = GOALS[0].position;
  let mostMetersAhead = -Infinity;
  for (const { position } of GOALS) {
    const metersFromTars = tarsBody.position.distanceTo(position);
    const metersFromBall = player.physicsPosition.distanceTo(position);
    const metersAhead = metersFromTars - metersFromBall;
    if (metersAhead < mostMetersAhead) continue;
    mostMetersAhead = metersAhead;
    goalPosition = position;
  }
  return goalPosition;
};

const placeBehindBall = (
  position: Vector3,
  goalPosition: Vector3,
  meters: number,
) => {
  position.subVectors(player.physicsPosition, goalPosition).setY(0);
  position.setLength(position.length() + meters).add(goalPosition);
};

export const kick = new Kick();
