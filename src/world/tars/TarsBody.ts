import {
  Ray,
  RigidBodyType,
  type Collider,
  type RigidBody,
} from "@dimforge/rapier3d";
import { MathUtils, Quaternion, Vector3 } from "three";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { FIXED_DELTA } from "../../engine/loop/FixedStep";
import { DOWN, FORWARD, RIGHT, UP } from "../axes";

const { clamp, damp, degToRad, lerp } = MathUtils;

export const PIVOT_HEIGHT_SHARES = {
  feet: 0,
  center: 0.5,
  hip: 0.8,
  hinge: 0.94,
};

const START_POSITION = Object.freeze(new Vector3(44, 0, 43.5));
const START_YAW_IN_RADIANS = 0.5;
const STANDING_STILL = Object.freeze(new Vector3());
const BRAKING_PACE = 0.3;
const FACING_TOLERANCE_IN_RADIANS = 0.2;
const SHARP_TURN_IN_RADIANS = degToRad(65);
const LARGEST_UPRIGHT_TILT_IN_RADIANS = degToRad(25);
const LARGEST_STANDING_TILT_IN_RADIANS = degToRad(2);
const STILL_SPEED_IN_METERS_PER_SECOND = 0.2;
const SECONDS_UNTIL_STILL = 0.3;
const SLOWEST_RISE_IN_RADIANS_PER_SECOND = 0.35;
const FASTEST_RISE_IN_RADIANS_PER_SECOND = 1.6;
const TURN_SPEED_IN_RADIANS_PER_SECOND = 2;
const PACE_DAMPING_IN_INVERSE_SECONDS = 2;
const SPEED_DAMPING_IN_INVERSE_SECONDS = 6;
const GROUND_RAY_HEIGHT_IN_METERS = 20;
const POSE_DAMPING_IN_INVERSE_SECONDS = 30;
const POSE_EASING =
  1 - Math.exp(-POSE_DAMPING_IN_INVERSE_SECONDS * FIXED_DELTA);

export type TarsColumn = {
  collider: Collider;
  halfExtents: Vector3;
  sideOffset: number;
  groundStepInMeters: number;
  position: Vector3;
  rotation: Quaternion;
  pivotHeightShare: number;
  angle: number;
  spin: number;
  shift: Vector3;
  liftForPlayerInMeters: number;
};

class TarsBody {
  rigidBody!: RigidBody;
  terrainCollider!: Collider;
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
  private secondsStill = 0;
  private lastTiltInRadians = 0;
  private isSwingingBack = false;
  private readonly rotation = this.facing.clone();
  private readonly offset = new Vector3();
  private readonly axis = new Vector3();
  private readonly turnRotation = new Quaternion();
  private readonly columnPosition = new Vector3();
  private readonly columnRotation = new Quaternion();
  private readonly groundRay = new Ray(
    { x: 0, y: GROUND_RAY_HEIGHT_IN_METERS, z: 0 },
    DOWN,
  );

  get isFacingTarget() {
    return Math.abs(this.radiansToTarget) < FACING_TOLERANCE_IN_RADIANS;
  }

  get isTargetTurnSharp() {
    return Math.abs(this.radiansToTarget) > SHARP_TURN_IN_RADIANS;
  }

  get tiltInRadians() {
    return this.getAxis(UP).angleTo(UP);
  }

  get isUpright() {
    return this.tiltInRadians < LARGEST_UPRIGHT_TILT_IN_RADIANS;
  }

  get isBackOnFeet() {
    const isVertical = this.tiltInRadians < LARGEST_STANDING_TILT_IN_RADIANS;
    return isVertical && this.isSwingingBack;
  }

  get isOnSide() {
    return Math.abs(this.getAxis(RIGHT).y) > Math.SQRT1_2;
  }

  get isFaceDown() {
    return this.getAxis(FORWARD).y > 0;
  }

  get isStill() {
    return this.secondsStill > SECONDS_UNTIL_STILL;
  }

  get isTumbling() {
    return !this.isHeld && !this.isStill;
  }

  private get isHeld() {
    return this.rigidBody.isKinematic();
  }

  findLowerColumns() {
    const upperSide = Math.sign(this.getAxis(RIGHT).y);
    return this.columns.filter(({ sideOffset }) => sideOffset * upperSide < 0);
  }

  private getAxis(direction: Vector3) {
    return this.axis.copy(direction).applyQuaternion(this.rotation);
  }

  aimAt(target: Vector3) {
    this.turnRotation.copy(this.facing).invert();
    this.offset.subVectors(target, this.position);
    this.offset.setY(0).applyQuaternion(this.turnRotation);
    this.metersToTarget = this.offset.length();
    this.radiansToTarget = Math.atan2(this.offset.x, this.offset.z);
  }

  turn(radians: number) {
    this.turnRotation.setFromAxisAngle(UP, radians);
    this.facing.premultiply(this.turnRotation);
    this.rotation.premultiply(this.turnRotation);
  }

  turnTowardsTarget() {
    const largestTurn = TURN_SPEED_IN_RADIANS_PER_SECOND * FIXED_DELTA;
    this.turn(clamp(this.radiansToTarget, -largestTurn, largestTurn));
  }

  turnAroundFoot(radians: number, sideOffset: number) {
    this.offset.set(sideOffset, 0, 0).applyQuaternion(this.facing);
    this.position.add(this.offset);
    this.turn(radians);
    this.offset.set(sideOffset, 0, 0).applyQuaternion(this.facing);
    this.position.sub(this.offset);
  }

  straighten() {
    this.isBraking = true;
    this.targetSpeed = 0;
    for (const column of this.columns) {
      column.pivotHeightShare = PIVOT_HEIGHT_SHARES.hip;
      column.angle = 0;
      column.spin = 0;
      column.shift.set(0, 0, 0);
    }
  }

  letGo() {
    if (!this.isHeld) return;
    this.rigidBody.setBodyType(RigidBodyType.Dynamic, true);
    this.rigidBody.setLinvel(STANDING_STILL, true);
  }

  hold() {
    if (this.isHeld) return;
    const right = this.getAxis(RIGHT).setY(0).normalize();
    this.facing.setFromUnitVectors(RIGHT, right);
    this.speed = 0;
    this.rigidBody.setBodyType(RigidBodyType.KinematicPositionBased, true);
  }

  update() {
    for (const column of this.columns) placeColumn(column);
    if (this.isHeld) this.move();
    else this.tumble();

    this.isSwingingBack = this.tiltInRadians < this.lastTiltInRadians;
    this.lastTiltInRadians = this.tiltInRadians;

    const { x, y, z } = this.rigidBody.linvel();
    const isMoving = Math.hypot(x, y, z) > STILL_SPEED_IN_METERS_PER_SECOND;
    this.secondsStill = isMoving ? 0 : this.secondsStill + FIXED_DELTA;
  }

  private move() {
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
    this.offset.set(0, 0, this.speed * FIXED_DELTA);
    this.position.add(this.offset.applyQuaternion(this.facing));

    const riseSpeed = lerp(
      SLOWEST_RISE_IN_RADIANS_PER_SECOND,
      FASTEST_RISE_IN_RADIANS_PER_SECOND,
      Math.abs(Math.sin(2 * this.tiltInRadians)),
    );
    this.rotation.rotateTowards(this.facing, riseSpeed * FIXED_DELTA);

    this.offset.copy(this.position).setY(this.findStandingHeight());
    this.rigidBody.setNextKinematicTranslation(this.offset);
    this.rigidBody.setNextKinematicRotation(this.rotation);
  }

  private findStandingHeight() {
    const groundHeight = this.findGroundHeight(this.position);
    let standingHeight = -Infinity;
    for (const column of this.columns) {
      this.columnPosition.copy(column.position).applyQuaternion(this.rotation);
      const heightAboveFeet = this.columnPosition.y;
      this.columnPosition.add(this.position);
      const columnGroundHeight = this.findGroundHeight(this.columnPosition);
      column.groundStepInMeters = columnGroundHeight - groundHeight;

      this.columnRotation.multiplyQuaternions(this.rotation, column.rotation);
      const up = this.axis.copy(UP);
      up.applyQuaternion(this.columnRotation.invert());
      const { x, y, z } = column.halfExtents;
      const reach =
        Math.abs(up.x) * x + Math.abs(up.y) * y + Math.abs(up.z) * z;
      const height = columnGroundHeight + reach - heightAboveFeet;
      standingHeight = Math.max(standingHeight, height);
    }
    return standingHeight;
  }

  private findGroundHeight({ x, z }: Vector3) {
    const { origin } = this.groundRay;
    origin.x = x;
    origin.z = z;
    const metersToGround = this.terrainCollider.castRay(
      this.groundRay,
      2 * GROUND_RAY_HEIGHT_IN_METERS,
      true,
    );
    // rays can slip through the seams between terrain cells
    if (metersToGround < 0) return this.rigidBody.translation().y;
    return GROUND_RAY_HEIGHT_IN_METERS - metersToGround;
  }

  private tumble() {
    this.position.copy(this.rigidBody.translation()).setY(0);
    this.rotation.copy(this.rigidBody.rotation());
  }

  debug(folder: DebugFolder) {
    folder.addBinding(this, "stepHeightInMeters", {
      label: "Step height",
      min: 0,
      max: 1,
    });
  }
}

const swing = new Quaternion();
const spin = new Quaternion();
const nextPosition = new Vector3();

const placeColumn = (column: TarsColumn) => {
  const { collider, halfExtents, position, rotation } = column;
  const pivotHeight = 2 * column.pivotHeightShare * halfExtents.y;
  swing.setFromAxisAngle(RIGHT, column.angle);
  spin.setFromAxisAngle(UP, column.spin);
  nextPosition.set(column.sideOffset, halfExtents.y - pivotHeight, 0);
  nextPosition.applyQuaternion(swing).add(column.shift);
  nextPosition.y += pivotHeight + column.groundStepInMeters;

  position.lerp(nextPosition, POSE_EASING);
  rotation.slerp(swing.multiply(spin), POSE_EASING);
  collider.setTranslationWrtParent(position);
  collider.setRotationWrtParent(rotation);
};

export const tarsBody = new TarsBody();
