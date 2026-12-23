import { Line3, MathUtils, Vector3 } from "three";
import { assets } from "../../../engine/assets/Assets";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { player } from "../../player/Player";
import { getTerrainHeight } from "../../terrain/heightfield";
import { tarsBody, type TarsColumn } from "../TarsBody";

const { damp } = MathUtils;

const SECONDS_AHEAD = 0.45;
const ROLLING_HEIGHT_IN_METERS = 1.2;
const HIGHEST_LIFT_IN_METERS = 1.6;
const LIFT_DAMPING_IN_INVERSE_SECONDS = 14;

class LetThrough {
  private readonly playerPath = new Line3();
  private readonly closestPoint = new Vector3();
  private readonly foot = new Vector3();

  update() {
    const { samples } = assets.resources.heightfield;
    const { physicsPosition, physicsVelocity } = player;
    const ground = getTerrainHeight(physicsPosition, samples);
    const isRolling = physicsPosition.y - ground < ROLLING_HEIGHT_IN_METERS;

    const { start, end } = this.playerPath;
    start.copy(physicsPosition).setY(0);
    end.copy(physicsVelocity).multiplyScalar(SECONDS_AHEAD).setY(0).add(start);

    const farthestColumn = this.findFarthestColumn();
    for (const column of tarsBody.columns) {
      const metersToPath = this.getMetersToPath(column);
      const isInTheWay = metersToPath < player.radius + column.halfExtents.x;
      const isLifted = isRolling && isInTheWay && column !== farthestColumn;
      if (isLifted) farthestColumn.shift.y = 0;
      column.liftForPlayerInMeters = damp(
        column.liftForPlayerInMeters,
        isLifted ? HIGHEST_LIFT_IN_METERS - metersToPath / 2 : 0,
        LIFT_DAMPING_IN_INVERSE_SECONDS,
        FIXED_DELTA,
      );
    }
  }

  private findFarthestColumn() {
    let [farthestColumn] = tarsBody.columns;
    let mostMeters = 0;
    for (const column of tarsBody.columns) {
      const meters = this.findFoot(column).distanceTo(this.playerPath.start);
      if (meters < mostMeters) continue;
      mostMeters = meters;
      farthestColumn = column;
    }
    return farthestColumn;
  }

  private getMetersToPath(column: TarsColumn) {
    const foot = this.findFoot(column);
    this.playerPath.closestPointToPoint(foot, true, this.closestPoint);
    return this.closestPoint.distanceTo(foot);
  }

  private findFoot({ body, halfExtents }: TarsColumn) {
    const { foot } = this;
    foot.set(0, -halfExtents.y, 0).applyQuaternion(body.rotation());
    return foot.add(body.translation()).setY(0);
  }
}

export const letThrough = new LetThrough();
