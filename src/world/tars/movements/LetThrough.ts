import { Capsule } from "@dimforge/rapier3d";
import { MathUtils, Quaternion } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { player } from "../../player/Player";
import { tarsBody, type TarsColumn } from "../TarsBody";

const SECONDS_TO_LOOK_AHEAD = 0.15;
const LIFT_IN_METERS = 1.5;
const LARGEST_LIFT_ON_GROUND_IN_METERS = 0.1;
const LIFT_DAMPING_IN_INVERSE_SECONDS = 20;
const NO_ROTATION = Object.freeze(new Quaternion());

class LetThrough {
  isPlayerAboutToHit = false;

  update() {
    const columnsOnGround = tarsBody.columns.filter(isOnGround);
    const secondsToHits = tarsBody.columns.map(getSecondsToHit);
    const secondsToLastHit = Math.max(...secondsToHits);
    this.isPlayerAboutToHit = Math.min(...secondsToHits) < Infinity;

    const canLift = player.isGrounded && tarsBody.isUpright;
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const isHitBeforeAnother = secondsToHits[index] < secondsToLastHit;
      const isOnlyOneOnGround =
        isOnGround(column) && columnsOnGround.length === 1;
      const shouldLift = canLift && isHitBeforeAnother && !isOnlyOneOnGround;
      column.liftForPlayerInMeters = MathUtils.damp(
        column.liftForPlayerInMeters,
        shouldLift ? LIFT_IN_METERS : 0,
        LIFT_DAMPING_IN_INVERSE_SECONDS,
        FIXED_DELTA,
      );
      column.shift.y += column.liftForPlayerInMeters;
    }
  }
}

const isOnGround = ({ liftForPlayerInMeters }: TarsColumn) =>
  liftForPlayerInMeters < LARGEST_LIFT_ON_GROUND_IN_METERS;

const getSecondsToHit = ({ collider }: TarsColumn) => {
  const playerShapeAsTallAsLift = new Capsule(LIFT_IN_METERS, player.radius);
  const hit = collider.castShape(
    tarsBody.rigidBody.linvel(),
    playerShapeAsTallAsLift,
    player.physicsPosition,
    NO_ROTATION,
    player.physicsVelocity,
    0,
    SECONDS_TO_LOOK_AHEAD,
    true,
  );
  if (!hit) return Infinity;
  return hit.time_of_impact;
};

export const letThrough = new LetThrough();
