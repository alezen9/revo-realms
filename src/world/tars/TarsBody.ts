import {
  Ray,
  RigidBodyType,
  type Collider,
  type RigidBody,
} from "@dimforge/rapier3d";
import { MathUtils, Quaternion, Vector3 } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../engine/time/FixedStep";
import { DOWN, FORWARD, RIGHT, UP } from "../axes";

const { degToRad, lerp } = MathUtils;

export const PIVOT_HEIGHT_FACTORS = {
  feet: 0,
  center: 0.5,
  hip: 0.8,
  shoulder: 0.94,
};
export const STEP_HEIGHT_IN_METERS = 0.25;

const START_POSITION = Object.freeze(new Vector3(39.7, 0, 40.9));
const START_YAW_IN_RADIANS = degToRad(60);
const POSE_DAMPING_IN_INVERSE_SECONDS = 30;
const SLOWEST_RISE_IN_RADIANS_PER_SECOND = 0.35;
const FASTEST_RISE_IN_RADIANS_PER_SECOND = 1.6;
const LARGEST_FACING_ERROR_IN_RADIANS = 0.2;
const LARGEST_TURN_WHILE_WALKING_IN_RADIANS = degToRad(65);
const LARGEST_UPRIGHT_TILT_IN_RADIANS = degToRad(25);
const LARGEST_TILT_ON_FEET_IN_RADIANS = degToRad(2);
const FASTEST_STILL_SPEED_IN_METERS_PER_SECOND = 0.2;
const SECONDS_UNTIL_STILL = 0.3;
const GROUND_RAY_HEIGHT_IN_METERS = 20;
const BOX_CORNERS = [
  new Vector3(-1, -1, -1),
  new Vector3(1, -1, -1),
  new Vector3(1, -1, 1),
  new Vector3(-1, -1, 1),
  new Vector3(-1, 1, -1),
  new Vector3(1, 1, -1),
  new Vector3(1, 1, 1),
  new Vector3(-1, 1, 1),
];

export type TarsColumn = {
  collider: Collider;
  halfExtents: Vector3;
  sideOffsetInMeters: number;
  position: Vector3;
  rotation: Quaternion;
  pivotHeightFactor: number;
  swingInRadians: number;
  twistInRadians: number;
  shift: Vector3;
  liftForPlayerInMeters: number;
  groundRiseInMeters: number;
  isStanding: boolean;
  lastFootPosition: Vector3;
};

class TarsBody {
  rigidBody!: RigidBody;
  terrainCollider!: Collider;
  readonly columns: TarsColumn[] = [];
  readonly position = START_POSITION.clone();
  metersToTarget = 0;
  radiansToTarget = 0;
  canRise = true;
  isBackOnFeet = false;

  private secondsStill = 0;
  private lastGroundHeightInMeters = 0;
  private readonly uprightRotation = new Quaternion().setFromAxisAngle(
    UP,
    START_YAW_IN_RADIANS,
  );
  private readonly rotation = this.uprightRotation.clone();
  private readonly turnRotation = new Quaternion();
  private readonly direction = new Vector3();
  private readonly offset = new Vector3();
  private readonly columnPosition = new Vector3();
  private readonly cornerPosition = new Vector3();
  private readonly groundRay = new Ray(
    { x: 0, y: GROUND_RAY_HEIGHT_IN_METERS, z: 0 },
    DOWN,
  );

  get legLengthInMeters() {
    return 2 * this.columns[0].halfExtents.y * PIVOT_HEIGHT_FACTORS.hip;
  }

  get isFacingTarget() {
    return Math.abs(this.radiansToTarget) < LARGEST_FACING_ERROR_IN_RADIANS;
  }

  get canTurnWhileWalking() {
    const radiansToTarget = Math.abs(this.radiansToTarget);
    return radiansToTarget <= LARGEST_TURN_WHILE_WALKING_IN_RADIANS;
  }

  get tiltInRadians() {
    return this.getBodyDirection(UP).angleTo(UP);
  }

  get isUpright() {
    return this.tiltInRadians < LARGEST_UPRIGHT_TILT_IN_RADIANS;
  }

  get isOnSide() {
    return Math.abs(this.getBodyDirection(RIGHT).y) > Math.SQRT1_2;
  }

  get isFaceDown() {
    return this.getBodyDirection(FORWARD).y > 0;
  }

  get isStill() {
    return this.secondsStill > SECONDS_UNTIL_STILL;
  }

  private get isMovedByRapier() {
    return this.rigidBody.isDynamic();
  }

  private getBodyDirection(direction: Vector3) {
    return this.direction.copy(direction).applyQuaternion(this.rotation);
  }

  findLowerColumns() {
    const upperSide = Math.sign(this.getBodyDirection(RIGHT).y);
    return this.columns.filter(
      ({ sideOffsetInMeters }) => sideOffsetInMeters * upperSide < 0,
    );
  }

  findFootDrop(column: TarsColumn) {
    const bodyGroundHeight = this.findGroundHeight(this.position);
    const footPosition = this.findFootPosition(column);
    return bodyGroundHeight - this.findGroundHeight(footPosition);
  }

  setTarget(target: Vector3) {
    this.turnRotation.copy(this.uprightRotation).invert();
    this.offset.subVectors(target, this.position);
    this.offset.setY(0).applyQuaternion(this.turnRotation);
    this.metersToTarget = this.offset.length();
    this.radiansToTarget = Math.atan2(this.offset.x, this.offset.z);
  }

  moveForward(meters: number) {
    this.offset.set(0, 0, meters).applyQuaternion(this.uprightRotation);
    this.position.add(this.offset);
  }

  turnBy(radians: number) {
    this.turnRotation.setFromAxisAngle(UP, radians);
    this.uprightRotation.premultiply(this.turnRotation);
    this.rotation.premultiply(this.turnRotation);
  }

  resetToStanding() {
    this.canRise = true;
    for (const column of this.columns) {
      column.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.hip;
      column.swingInRadians = 0;
      column.twistInRadians = 0;
      column.shift.set(0, 0, 0);
      column.isStanding = false;
      column.lastFootPosition.copy(this.findFootPosition(column));
    }
  }

  handToRapier() {
    if (this.isMovedByRapier) return;
    this.rigidBody.setBodyType(RigidBodyType.Dynamic, true);
    this.rigidBody.setLinvel(new Vector3(), true);
  }

  takeFromRapier() {
    if (!this.isMovedByRapier) return;
    const right = this.getBodyDirection(RIGHT).setY(0).normalize();
    this.uprightRotation.setFromUnitVectors(RIGHT, right);
    this.rigidBody.setBodyType(RigidBodyType.KinematicPositionBased, true);
  }

  update() {
    const lastTiltInRadians = this.tiltInRadians;
    for (const column of this.columns) poseColumn(column);
    if (this.isMovedByRapier) this.copyPoseFromRapier();
    else this.move();

    const isSwingingBack = this.tiltInRadians < lastTiltInRadians;
    const isVertical = this.tiltInRadians < LARGEST_TILT_ON_FEET_IN_RADIANS;
    this.isBackOnFeet = isSwingingBack && isVertical;

    const { x, y, z } = this.rigidBody.linvel();
    const speed = Math.hypot(x, y, z);
    const isMoving = speed > FASTEST_STILL_SPEED_IN_METERS_PER_SECOND;
    this.secondsStill = isMoving
      ? 0
      : this.secondsStill + FIXED_DELTA_IN_SECONDS;
  }

  private copyPoseFromRapier() {
    this.position.copy(this.rigidBody.translation()).setY(0);
    this.rotation.copy(this.rigidBody.rotation());
  }

  private move() {
    this.moveBodyOverStandingFeet();

    const riseSpeedInRadiansPerSecond = lerp(
      SLOWEST_RISE_IN_RADIANS_PER_SECOND,
      FASTEST_RISE_IN_RADIANS_PER_SECOND,
      Math.abs(Math.sin(2 * this.tiltInRadians)),
    );
    const largestRise = riseSpeedInRadiansPerSecond * FIXED_DELTA_IN_SECONDS;
    if (this.canRise)
      this.rotation.rotateTowards(this.uprightRotation, largestRise);
    this.rigidBody.setNextKinematicRotation(this.rotation);
    this.standOnGround();
  }

  private moveBodyOverStandingFeet() {
    let standingFeet = 0;
    this.offset.set(0, 0, 0);
    for (const column of this.columns) {
      if (!column.isStanding) continue;
      this.offset.add(column.lastFootPosition);
      this.offset.sub(this.findFootPosition(column));
      standingFeet++;
    }
    if (standingFeet === 0) return;
    this.position.addScaledVector(this.offset, 1 / standingFeet).setY(0);
  }

  private findFootPosition({ position, rotation, halfExtents }: TarsColumn) {
    this.columnPosition.set(0, -halfExtents.y, 0).applyQuaternion(rotation);
    this.columnPosition.add(position).applyQuaternion(this.rotation);
    return this.columnPosition.add(this.position);
  }

  private standOnGround() {
    const bodyGroundHeight = this.findGroundHeight(this.position);
    const uprightFactor = this.getBodyDirection(UP).y;
    let bodyHeight = -Infinity;
    for (const column of this.columns) {
      this.columnPosition.copy(column.position).applyQuaternion(this.rotation);
      this.columnPosition.add(this.position);
      const groundHeight = this.findGroundHeight(this.columnPosition);
      column.groundRiseInMeters =
        uprightFactor * (groundHeight - bodyGroundHeight);
      bodyHeight = Math.max(bodyHeight, this.findHeightOnGround(column));
    }
    this.offset.copy(this.position).setY(bodyHeight);
    this.rigidBody.setNextKinematicTranslation(this.offset);
  }

  private findHeightOnGround({ position, rotation, halfExtents }: TarsColumn) {
    let heightOnGround = -Infinity;
    for (const corner of BOX_CORNERS) {
      this.cornerPosition.copy(corner).multiply(halfExtents);
      this.cornerPosition.applyQuaternion(rotation).add(position);
      this.cornerPosition.applyQuaternion(this.rotation).add(this.position);
      const groundHeight = this.findGroundHeight(this.cornerPosition);
      heightOnGround = Math.max(
        heightOnGround,
        groundHeight - this.cornerPosition.y,
      );
    }
    return heightOnGround;
  }

  private findGroundHeight({ x, z }: Vector3) {
    this.groundRay.origin.x = x;
    this.groundRay.origin.z = z;
    const metersToGround = this.terrainCollider.castRay(
      this.groundRay,
      2 * GROUND_RAY_HEIGHT_IN_METERS,
      true,
    );
    const hasFoundGround = metersToGround >= 0;
    if (hasFoundGround)
      this.lastGroundHeightInMeters =
        GROUND_RAY_HEIGHT_IN_METERS - metersToGround;
    return this.lastGroundHeightInMeters;
  }
}

const swingRotation = new Quaternion();
const twistRotation = new Quaternion();
const targetPosition = new Vector3();

const poseColumn = (column: TarsColumn) => {
  const halfHeight = column.halfExtents.y;
  const pivotHeight = 2 * column.pivotHeightFactor * halfHeight;
  swingRotation.setFromAxisAngle(RIGHT, column.swingInRadians);
  twistRotation.setFromAxisAngle(UP, column.twistInRadians);
  targetPosition.set(column.sideOffsetInMeters, halfHeight - pivotHeight, 0);
  targetPosition.applyQuaternion(swingRotation).add(column.shift);
  targetPosition.y +=
    pivotHeight + column.groundRiseInMeters + column.liftForPlayerInMeters;

  const easing =
    1 - Math.exp(-POSE_DAMPING_IN_INVERSE_SECONDS * FIXED_DELTA_IN_SECONDS);
  column.position.lerp(targetPosition, easing);
  column.rotation.slerp(swingRotation.multiply(twistRotation), easing);
  column.collider.setTranslationWrtParent(column.position);
  column.collider.setRotationWrtParent(column.rotation);
};

export const tarsBody = new TarsBody();
