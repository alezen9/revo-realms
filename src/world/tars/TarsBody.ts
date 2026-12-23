import type { RigidBody } from "@dimforge/rapier3d";
import { MathUtils, Quaternion, Vector3 } from "three";
import { assets } from "../../engine/assets/Assets";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { FIXED_DELTA } from "../../engine/loop/FixedStep";
import { RIGHT, UP } from "../axes";
import { getTerrainHeight } from "../terrain/heightfield";

const { clamp, damp, degToRad, euclideanModulo } = MathUtils;

const START_POSITION = Object.freeze(new Vector3(44, 0, 43.5));
const START_YAW_IN_RADIANS = 0.5;
const HIP_HEIGHT_SHARE = 0.8;
const BRAKING_PACE = 0.3;
const FACING_TOLERANCE_IN_RADIANS = 0.2;
const SHARP_TURN_IN_RADIANS = degToRad(65);
const TURN_SPEED_IN_RADIANS_PER_SECOND = 2;
const PACE_DAMPING_IN_INVERSE_SECONDS = 2;
const SPEED_DAMPING_IN_INVERSE_SECONDS = 6;
const SHIFT_DAMPING_IN_INVERSE_SECONDS = 20;

export type TarsColumn = {
  body: RigidBody;
  halfExtents: Vector3;
  sideOffset: number;
  pivotHeightShare: number;
  angle: number;
  spin: number;
  shift: Vector3;
  easedSpin: number;
  easedShift: Vector3;
  liftForPlayerInMeters: number;
};

class TarsBody {
  readonly columns: TarsColumn[] = [];
  readonly position = START_POSITION.clone();
  readonly facing = new Quaternion().setFromAxisAngle(UP, START_YAW_IN_RADIANS);
  metersToTarget = 0;
  radiansToTarget = 0;
  stepHeightInMeters = 0.25;
  isBraking = true;
  pace = BRAKING_PACE;
  targetSpeed = 0;

  private speed = 0;
  private yaw = START_YAW_IN_RADIANS;
  private readonly offset = new Vector3();
  private readonly swing = new Quaternion();
  private readonly columnPosition = new Vector3();
  private readonly columnRotation = new Quaternion();

  get isFacingTarget() {
    return Math.abs(this.radiansToTarget) < FACING_TOLERANCE_IN_RADIANS;
  }

  get isTargetTurnSharp() {
    return Math.abs(this.radiansToTarget) > SHARP_TURN_IN_RADIANS;
  }

  aimAt(target: Vector3) {
    const toTargetX = target.x - this.position.x;
    const toTargetZ = target.z - this.position.z;
    const turn = Math.atan2(toTargetX, toTargetZ) - this.yaw;
    this.metersToTarget = Math.hypot(toTargetX, toTargetZ);
    this.radiansToTarget =
      euclideanModulo(turn + Math.PI, 2 * Math.PI) - Math.PI;
  }

  turn(radians: number) {
    this.yaw += radians;
    this.facing.setFromAxisAngle(UP, this.yaw);
  }

  turnTowardsTarget() {
    const largestTurn = TURN_SPEED_IN_RADIANS_PER_SECOND * FIXED_DELTA;
    this.turn(clamp(this.radiansToTarget, -largestTurn, largestTurn));
  }

  turnAroundFoot(radians: number, sideOffset: number) {
    const { position, facing, offset } = this;
    position.add(offset.set(sideOffset, 0, 0).applyQuaternion(facing));
    this.turn(radians);
    position.sub(offset.set(sideOffset, 0, 0).applyQuaternion(facing));
  }

  straighten() {
    this.isBraking = true;
    this.targetSpeed = 0;
    for (const column of this.columns) {
      column.pivotHeightShare = HIP_HEIGHT_SHARE;
      column.angle = 0;
      column.spin = 0;
      column.shift.set(0, 0, 0);
      // after a full turn rapier would spin the column all the way back
      column.body.setRotation(this.facing, true);
    }
  }

  update() {
    this.pace = damp(
      this.pace,
      this.isBraking ? BRAKING_PACE : 1,
      PACE_DAMPING_IN_INVERSE_SECONDS,
      FIXED_DELTA,
    );
    this.speed = damp(
      this.speed,
      this.targetSpeed,
      SPEED_DAMPING_IN_INVERSE_SECONDS,
      FIXED_DELTA,
    );
    const { position, offset, facing } = this;
    offset.set(0, 0, this.speed * FIXED_DELTA).applyQuaternion(facing);
    position.add(offset);

    let centerHeight = 0;
    for (const column of this.columns) {
      easeShift(column);
      centerHeight = Math.max(centerHeight, getReachBelowCenter(column));
    }
    for (const column of this.columns) this.placeColumn(column, centerHeight);
  }

  private placeColumn(column: TarsColumn, centerHeight: number) {
    const { position, facing, swing, columnPosition, columnRotation } = this;
    const { body, sideOffset, angle, easedShift, easedSpin } = column;
    const { samples } = assets.resources.heightfield;
    const pivotHeight = getPivotAboveCenter(column);

    swing.setFromAxisAngle(RIGHT, angle);
    columnPosition.set(sideOffset, -pivotHeight, 0).applyQuaternion(swing);
    columnPosition.y += pivotHeight + centerHeight;
    columnPosition.add(easedShift).applyQuaternion(facing).add(position);
    columnPosition.y += getTerrainHeight(columnPosition, samples);
    columnPosition.y += column.liftForPlayerInMeters;
    body.setNextKinematicTranslation(columnPosition);

    columnRotation.multiplyQuaternions(facing, swing);
    columnRotation.multiply(swing.setFromAxisAngle(UP, easedSpin));
    body.setNextKinematicRotation(columnRotation);
  }

  debug(folder: DebugFolder) {
    folder.addBinding(this, "stepHeightInMeters", {
      label: "Step height",
      min: 0,
      max: 1,
    });
  }
}

const getPivotAboveCenter = ({ halfExtents, pivotHeightShare }: TarsColumn) =>
  (2 * pivotHeightShare - 1) * halfExtents.y;

const getReachBelowCenter = (column: TarsColumn) => {
  const { halfExtents, angle, easedShift } = column;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const rise = getPivotAboveCenter(column) * (1 - cosine) + easedShift.y;
  const halfHeight =
    halfExtents.y * Math.abs(cosine) + halfExtents.z * Math.abs(sine);
  return halfHeight - rise;
};

const easeShift = (column: TarsColumn) => {
  const { shift, spin, easedShift, easedSpin } = column;
  const share = 1 - Math.exp(-SHIFT_DAMPING_IN_INVERSE_SECONDS * FIXED_DELTA);
  easedShift.lerp(shift, share);
  column.easedSpin = MathUtils.lerp(easedSpin, spin, share);
};

export const tarsBody = new TarsBody();
