import { Capsule } from "@dimforge/rapier3d";
import { MathUtils, Quaternion } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { player } from "../../player/Player";
import { tarsBody, type TarsColumn } from "../TarsBody";

const SECONDS_AHEAD = 0.15;
const LIFT_IN_METERS = 1.5;
const LARGEST_LIFT_OF_A_STANDING_FOOT_IN_METERS = 0.1;
const LIFT_DAMPING_IN_INVERSE_SECONDS = 20;
const NO_ROTATION = Object.freeze(new Quaternion());

class LetThrough {
  isPlayerInTheWay = false;

  update() {
    const feetDown = tarsBody.columns.filter(isFootDown).length;
    const secondsToHits = tarsBody.columns.map(getSecondsToHit);
    const secondsToLastHit = Math.max(...secondsToHits);
    this.isPlayerInTheWay = Math.min(...secondsToHits) < Infinity;

    const canLift = player.isGrounded && tarsBody.isUpright;
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const isHitLast = secondsToHits[index] === secondsToLastHit;
      const isOnlyFootDown = isFootDown(column) && feetDown === 1;
      const isLifted = canLift && !isHitLast && !isOnlyFootDown;
      column.liftForPlayerInMeters = MathUtils.damp(
        column.liftForPlayerInMeters,
        isLifted ? LIFT_IN_METERS : 0,
        LIFT_DAMPING_IN_INVERSE_SECONDS,
        FIXED_DELTA,
      );
      column.shift.y += column.liftForPlayerInMeters;
    }
  }
}

const isFootDown = ({ liftForPlayerInMeters }: TarsColumn) =>
  liftForPlayerInMeters < LARGEST_LIFT_OF_A_STANDING_FOOT_IN_METERS;

const getSecondsToHit = ({ collider }: TarsColumn) => {
  const lane = new Capsule(LIFT_IN_METERS, player.radius);
  const hit = collider.castShape(
    tarsBody.rigidBody.linvel(),
    lane,
    player.physicsPosition,
    NO_ROTATION,
    player.physicsVelocity,
    0,
    SECONDS_AHEAD,
    true,
  );
  if (!hit) return Infinity;
  return hit.time_of_impact;
};

export const letThrough = new LetThrough();
