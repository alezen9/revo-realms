import { MathUtils, Quaternion, Vector3 } from "three";
import type { RigidBody } from "@dimforge/rapier3d";
import { assets } from "../../engine/assets/Assets";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { UP } from "../axes";
import { guidingWind } from "../guidingWind/GuidingWind";
import { player } from "../player/Player";
import { getTerrainHeight } from "../terrain/heightfield";
import { TarsIdle } from "./TarsIdle";
import { TarsPath } from "./TarsPath";

const START_POSITION = Object.freeze(new Vector3(44, 0, 43.5));
const START_YAW = 0.5;
const HIP_AXIS = Object.freeze(new Vector3(1, 0, 0));
const FULL_TURN = 2 * Math.PI;

const GAITS = {
  standing: {
    columnSides: [0, 0, 0, 0],
    swingAngle: 0,
    hipHeight: 0.8,
    stepsPerSecond: 0,
    brakingDistanceInMeters: Infinity,
  },
  turning: {
    columnSides: [1, 1, -1, -1],
    swingAngle: MathUtils.degToRad(20),
    hipHeight: 0.8,
    stepsPerSecond: 1.6,
    brakingDistanceInMeters: Infinity,
  },
  halves: {
    columnSides: [1, 1, -1, -1],
    swingAngle: MathUtils.degToRad(20),
    hipHeight: 0.8,
    stepsPerSecond: 1.6,
    brakingDistanceInMeters: 3,
  },
  crutches: {
    columnSides: [1, -1, -1, 1],
    swingAngle: MathUtils.degToRad(28),
    hipHeight: 0.8,
    stepsPerSecond: 2,
    brakingDistanceInMeters: 3,
  },
  wheel: {
    columnDelays: [0, 1 / 6, 1 / 3, 0],
    closingTurns: 1 / 3,
    hipHeight: 0.5,
    stepsPerSecond: 1.6,
    brakingDistanceInMeters: 40,
  },
};

const SECONDS_BETWEEN_SEARCHES = 0.5;
const CLOSE_ENOUGH_IN_METERS = 6;
const CLOSE_ENOUGH_TO_PLAY_IN_METERS = 4.5;
const LEAD_IN_METERS = 15;
const LEAD_ASIDE_IN_RADIANS = 0.35;
const CRUTCHES_TRIP_IN_METERS = 12;
const FACING_TOLERANCE_IN_RADIANS = 0.2;
const BRAKING_PACE = 0.3;
const LARGEST_TURN_PER_STEP_IN_RADIANS = MathUtils.degToRad(65);
const TURN_SPEED_IN_RADIANS_PER_SECOND = 2;
const PACE_DAMPING_IN_INVERSE_SECONDS = 2;
const STRIDE_DAMPING_IN_INVERSE_SECONDS = 6;
const SPEED_DAMPING_IN_INVERSE_SECONDS = 6;
const LIFT_DAMPING_IN_INVERSE_SECONDS = 12;

const config = {
  shortestTripInMeters: 7.5,
  rollDistanceInMeters: 50,
  stepHeightInMeters: 0.25,
};

export type TarsColumn = {
  body: RigidBody;
  halfExtents: Vector3;
  sideOffset: number;
  angle: number;
  lift: number;
  slide: Vector3;
  twist: Quaternion;
};

type Gait = keyof typeof GAITS;

export class TarsMovement {
  private gait: Gait = "standing";
  private progress = 0;
  private lastTurn = Infinity;
  private leadingSide = 1;
  private pace = 0;
  private stride = 0;
  private speed = 0;
  private hipHeight = 0;
  private yaw = START_YAW;
  private stepStartYaw = START_YAW;
  private targetYaw = START_YAW;
  private secondsToNextSearch = 0;
  private metersToTarget = 0;
  private radiansToTarget = 0;
  private isFacingTarget = false;
  private wantsToPlay = false;
  private pausedLandmark?: Vector3;

  private readonly path = new TarsPath();
  private readonly idle: TarsIdle;
  private readonly position = START_POSITION.clone();
  private readonly destination = new Vector3();
  private readonly toLandmark = new Vector3();
  private readonly toTarget = new Vector3();
  private readonly movement = new Vector3();
  private readonly facing = new Quaternion();
  private readonly toStandingFeet = new Vector3();
  private readonly hip = new Vector3();
  private readonly swing = new Quaternion();
  private readonly columnPosition = new Vector3();
  private readonly columnRotation = new Quaternion();

  constructor(private readonly columns: TarsColumn[]) {
    this.idle = new TarsIdle(columns);
    this.facing.setFromAxisAngle(UP, this.yaw);
  }

  beforePhysics(delta: number) {
    this.updatePath(delta);
    if (this.gait === "standing") this.idle.update(delta, this.path.hasArrived);
    if (this.areColumnsTogether) this.startGait();
    this.updateProgress(delta);
    this.turnBody(delta);
    this.swingColumns(delta);
    this.moveBody(delta);
    this.placeColumns();
  }

  private updatePath(delta: number) {
    const { path, position, destination, toTarget } = this;
    this.secondsToNextSearch -= delta;
    if (this.secondsToNextSearch <= 0) {
      this.wantsToPlay = this.idle.isDue;
      this.updateDestination();
      const closeEnoughInMeters = this.wantsToPlay
        ? CLOSE_ENOUGH_TO_PLAY_IN_METERS
        : CLOSE_ENOUGH_IN_METERS;
      path.find(position, destination, closeEnoughInMeters);
      this.secondsToNextSearch = SECONDS_BETWEEN_SEARCHES;
    }

    const target = path.hasArrived ? player.physicsPosition : path.nextPoint;
    const { x, z } = toTarget.subVectors(target, position).setY(0);
    // a turn keeps its aim, or he would spin after a circling player
    if (this.gait !== "turning") this.targetYaw = Math.atan2(x, z);
    this.metersToTarget = toTarget.length();
    this.radiansToTarget = getTurn(this.yaw, this.targetYaw);
    this.isFacingTarget =
      Math.abs(this.radiansToTarget) < FACING_TOLERANCE_IN_RADIANS;
  }

  private updateDestination() {
    const { destination, toLandmark } = this;
    destination.copy(player.physicsPosition).setY(0);
    const landmark = guidingWind.targetPosition;
    if (this.wantsToPlay) this.pausedLandmark = landmark;
    if (!this.idle.isPlayerResting) this.pausedLandmark = undefined;
    const isPaused = landmark === this.pausedLandmark;
    if (!landmark || isPaused) return;
    toLandmark
      .subVectors(landmark, destination)
      .setY(0)
      .setLength(LEAD_IN_METERS + CLOSE_ENOUGH_IN_METERS)
      .applyAxisAngle(UP, LEAD_ASIDE_IN_RADIANS);
    destination.add(toLandmark);
  }

  private get areColumnsTogether() {
    const { gait, progress, lastTurn } = this;
    if (gait === "standing") return !this.idle.isPlaying;
    if (gait === "wheel")
      return progress >= lastTurn + GAITS.wheel.closingTurns;
    return progress >= 1;
  }

  private startGait() {
    this.gait = this.pickGait();
    this.progress = 0;
    this.lastTurn = Infinity;
    this.leadingSide *= -1;
    this.stepStartYaw = this.yaw;
    for (const column of this.columns) {
      column.angle = 0;
      // after a full turn rapier would spin the column all the way back
      column.body.setRotation(this.facing, true);
    }
    if (this.gait === "standing" && this.wantsToPlay) this.idle.start();
  }

  private pickGait(): Gait {
    const { metersToWalk, hasArrived } = this.path;
    const isPlayerFar = metersToWalk > config.shortestTripInMeters;
    const canStay = !isPlayerFar && !this.wantsToPlay;
    if (this.gait === "standing" && canStay) return "standing";
    if (hasArrived && this.isFacingTarget) return "standing";
    const isMoving = this.gait !== "standing" && this.gait !== "turning";
    const isTurnSharp =
      Math.abs(this.radiansToTarget) > LARGEST_TURN_PER_STEP_IN_RADIANS;
    const canTurnOnTheWay = isMoving && !hasArrived && !isTurnSharp;
    if (!this.isFacingTarget && !canTurnOnTheWay) return "turning";
    const isWayLong = this.metersToTarget > config.rollDistanceInMeters;
    if (isWayLong && this.isFacingTarget) return "wheel";
    if (metersToWalk > CRUTCHES_TRIP_IN_METERS) return "crutches";
    return "halves";
  }

  private updateProgress(delta: number) {
    const { gait, metersToTarget, isFacingTarget } = this;
    const { brakingDistanceInMeters, stepsPerSecond } = GAITS[gait];
    const isClose = metersToTarget < brakingDistanceInMeters;
    const isBraking = isClose || !isFacingTarget;
    const isRolling = gait === "wheel" && this.lastTurn === Infinity;
    if (isRolling && isBraking) this.lastTurn = Math.ceil(this.progress) + 1;

    const targetPace = isBraking ? BRAKING_PACE : 1;
    this.pace = MathUtils.damp(
      this.pace,
      targetPace,
      PACE_DAMPING_IN_INVERSE_SECONDS,
      delta,
    );
    const stepPace = gait === "turning" ? 1 : this.pace;
    this.progress += stepsPerSecond * stepPace * delta;
  }

  private turnBody(delta: number) {
    if (this.gait === "standing") return;
    if (this.gait === "turning") {
      this.turnAroundStandingFeet();
      return;
    }
    if (this.gait === "wheel" && !this.isFacingTarget) return;
    const largestTurn = TURN_SPEED_IN_RADIANS_PER_SECOND * delta;
    this.yaw += MathUtils.clamp(
      this.radiansToTarget,
      -largestTurn,
      largestTurn,
    );
    this.facing.setFromAxisAngle(UP, this.yaw);
    const fullStride = Math.max(0, Math.cos(this.radiansToTarget)) ** 2;
    const stride = this.path.hasArrived ? 0 : fullStride;
    this.stride = MathUtils.damp(
      this.stride,
      stride,
      STRIDE_DAMPING_IN_INVERSE_SECONDS,
      delta,
    );
  }

  private turnAroundStandingFeet() {
    const { columns, position, facing, toStandingFeet, leadingSide } = this;
    const turn = getTurn(this.stepStartYaw, this.targetYaw);
    const steps = Math.ceil(Math.abs(turn) / LARGEST_TURN_PER_STEP_IN_RADIANS);
    const turnedPart = MathUtils.smoothstep(this.progress, 0, 1);
    this.yaw = this.stepStartYaw + (turn / steps) * turnedPart;

    const [outer, inner] = columns;
    const middleOffset = (outer.sideOffset + inner.sideOffset) / 2;
    const standingOffset = middleOffset * leadingSide;
    toStandingFeet.set(standingOffset, 0, 0).applyQuaternion(facing);
    position.add(toStandingFeet);
    facing.setFromAxisAngle(UP, this.yaw);
    toStandingFeet.set(standingOffset, 0, 0).applyQuaternion(facing);
    position.sub(toStandingFeet);
  }

  private swingColumns(delta: number) {
    const { columns } = this;
    let push = 0;
    this.hipHeight = 0;

    for (let index = 0; index < columns.length; index++) {
      const column = columns[index];
      const angle = this.getAngle(index);
      const turnedAngle = angle - column.angle;
      const lift = this.getLift(index);
      column.angle = angle;
      column.lift = MathUtils.damp(
        column.lift,
        lift,
        LIFT_DAMPING_IN_INVERSE_SECONDS,
        delta,
      );

      const reach = getReach(column, this.getHipToCenter(column));
      const isCarrying = reach > this.hipHeight;
      if (!isCarrying) continue;
      this.hipHeight = reach;
      push = turnedAngle * reach;
    }

    const pushSpeed = push / delta;
    this.speed = MathUtils.damp(
      this.speed,
      pushSpeed,
      SPEED_DAMPING_IN_INVERSE_SECONDS,
      delta,
    );
  }

  private getAngle(index: number) {
    const { gait, progress, lastTurn, leadingSide, stride } = this;
    if (gait === "wheel") {
      const turns = progress - GAITS.wheel.columnDelays[index];
      return MathUtils.clamp(turns, 0, lastTurn) * FULL_TURN;
    }
    const { columnSides, swingAngle } = GAITS[gait];
    const side = columnSides[index] * leadingSide;
    if (gait === "turning") {
      const swingSide = leadingSide * Math.sign(this.radiansToTarget);
      const swing = side < 0 ? Math.sin(progress * Math.PI) ** 2 : 0;
      return swingSide * swingAngle * swing;
    }
    const isFirstHalf = progress < 0.5;
    const isPlanted = isFirstHalf ? side > 0 : side < 0;
    const plantedSwing = 1 - Math.abs(2 * progress - 1);
    const liftedSwing = Math.sin(progress * Math.PI);
    const swing = isPlanted ? plantedSwing : liftedSwing;
    return side * swingAngle * stride * swing;
  }

  private getLift(index: number) {
    const { gait, progress, leadingSide, pace } = this;
    if (gait === "wheel") return 0;
    const side = GAITS[gait].columnSides[index] * leadingSide;
    if (gait === "turning") {
      const lift = -side * Math.sin(progress * Math.PI);
      return Math.max(0, lift) * config.stepHeightInMeters;
    }
    const forwardSwing = -side * Math.cos(progress * Math.PI);
    return Math.max(0, forwardSwing) * config.stepHeightInMeters * pace;
  }

  private getHipToCenter({ halfExtents, lift }: TarsColumn) {
    const hipAboveCenter = GAITS[this.gait].hipHeight - 0.5;
    return hipAboveCenter * 2 * halfExtents.y - lift;
  }

  private moveBody(delta: number) {
    const { position, movement, facing } = this;
    movement.set(0, 0, this.speed * delta).applyQuaternion(facing);
    position.add(movement);
  }

  private placeColumns() {
    const { hip, facing, swing, columnPosition, columnRotation } = this;
    const { samples } = assets.resources.heightfield;
    hip.copy(this.position).setY(this.hipHeight);

    for (const column of this.columns) {
      const { body, sideOffset, angle, slide, twist } = column;
      swing.setFromAxisAngle(HIP_AXIS, angle);
      columnRotation.multiplyQuaternions(facing, swing);
      columnPosition.set(sideOffset, -this.getHipToCenter(column), 0);
      columnPosition.add(slide);
      columnPosition.applyQuaternion(columnRotation).add(hip);
      columnPosition.y += getTerrainHeight(columnPosition, samples);
      body.setNextKinematicTranslation(columnPosition);
      body.setNextKinematicRotation(columnRotation.multiply(twist));
    }
  }

  debug(parent: DebugFolder) {
    const folder = parent.addFolder({ title: "Movement", expanded: false });
    folder.addBinding(config, "shortestTripInMeters", {
      label: "Shortest trip",
      min: 2.5,
      max: 20,
    });
    folder.addBinding(config, "rollDistanceInMeters", {
      label: "Wheel distance",
      min: 45,
      max: 100,
    });
    folder.addBinding(GAITS.halves, "stepsPerSecond", {
      label: "Halves walk steps per second",
      min: 0.5,
      max: 4,
    });
    folder.addBinding(GAITS.crutches, "stepsPerSecond", {
      label: "Crutches walk steps per second",
      min: 0.5,
      max: 4,
    });
    folder.addBinding(GAITS.wheel, "stepsPerSecond", {
      label: "Wheel turns per second",
      min: 0.5,
      max: 3,
    });
    folder.addBinding(GAITS.turning, "swingAngle", {
      label: "Leg swing while turning",
      min: 0,
      max: 0.6,
    });
    folder.addBinding(config, "stepHeightInMeters", {
      label: "Step height",
      min: 0,
      max: 1,
    });
    this.idle.debug(folder);
  }
}

const getReach = (column: TarsColumn, hipToCenter: number) => {
  const { halfExtents, angle } = column;
  const cosine = Math.cos(angle);
  const bottomReach = (hipToCenter + halfExtents.y) * cosine;
  const topReach = (hipToCenter - halfExtents.y) * cosine;
  const cornerReach = halfExtents.z * Math.abs(Math.sin(angle));
  return Math.max(bottomReach, topReach) + cornerReach;
};

const getTurn = (fromYaw: number, toYaw: number) => {
  const turn = toYaw - fromYaw + Math.PI;
  return MathUtils.euclideanModulo(turn, FULL_TURN) - Math.PI;
};
