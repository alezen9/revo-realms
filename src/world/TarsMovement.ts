import { MathUtils, Quaternion, Vector3 } from "three";
import {
  ColliderDesc,
  QueryFilterFlags,
  RigidBodyDesc,
  type Collider,
  type RigidBody,
} from "@dimforge/rapier3d";
import { assets } from "../engine/assets/Assets";
import type { DebugFolder } from "../engine/debug/DebugPanel";
import { physics } from "../engine/physics/Physics";
import { UP } from "./axes";
import { player } from "./player/Player";
import { getTerrainHeight } from "./terrain/heightfield";

const START_POSITION = Object.freeze(new Vector3(44, 1, 43.5));
const START_YAW = 0.5;
const HIP_AXIS = Object.freeze(new Vector3(1, 0, 0));
const FULL_TURN = 2 * Math.PI;
const BODY_RADIUS = 1;
const GROUND_GAP = 0.05;
const NO_COLLISIONS = 0;
const GROUND_SNAP_DISTANCE = 1;

const GAITS = {
  standing: {
    columnSides: [0, 0, 0, 0],
    swingAngle: 0,
    hipHeight: 0.8,
  },
  halves: {
    columnSides: [1, 1, -1, -1],
    swingAngle: MathUtils.degToRad(20),
    hipHeight: 0.8,
  },
  crutches: {
    columnSides: [1, -1, -1, 1],
    swingAngle: MathUtils.degToRad(28),
    hipHeight: 0.8,
  },
  wheel: {
    columnDelays: [0, 1 / 6, 1 / 3, 0],
    closingTurns: 1 / 3,
    hipHeight: 0.5,
  },
};

const config = {
  tempo: { standing: 0, halves: 1.6, crutches: 2, wheel: 1.6 },
  followDistance: 9,
  crutchesDistance: 18,
  wheelDistance: 50,
  wheelArrivalDistance: 40,
  arrivalPace: 0.3,
  stepHeight: 0.25,
  turnSpeed: 2,
  fallSpeed: 20,
  paceDamping: 2,
  speedDamping: 6,
  liftDamping: 12,
};

export type TarsColumn = {
  body: RigidBody;
  halfExtents: Vector3;
  sideOffset: number;
  angle: number;
  lift: number;
};

type Gait = keyof typeof GAITS;

export class TarsMovement {
  private gait: Gait = "standing";
  private progress = 0;
  private lastTurn = Infinity;
  private leadingSide = 1;
  private pace = 0;
  private speed = 0;
  private hipHeight = 0;
  private playerDistance = 0;

  private readonly body: RigidBody;
  private readonly collider: Collider;
  private readonly controller = physics.createCharacterController(GROUND_GAP);
  private readonly position = START_POSITION.clone();
  private readonly movement = new Vector3();
  private readonly toPlayer = new Vector3();
  private readonly facing = new Quaternion();
  private readonly facingPlayer = new Quaternion();
  private readonly hip = new Vector3();
  private readonly swing = new Quaternion();
  private readonly columnPosition = new Vector3();
  private readonly columnRotation = new Quaternion();

  constructor(private readonly columns: TarsColumn[]) {
    this.facing.setFromAxisAngle(UP, START_YAW);
    this.controller.enableSnapToGround(GROUND_SNAP_DISTANCE);

    const { x, y, z } = START_POSITION;
    const bodyDesc = RigidBodyDesc.kinematicPositionBased();
    this.body = physics.addBody(bodyDesc.setTranslation(x, y, z));
    const ball = ColliderDesc.ball(BODY_RADIUS);
    ball.setCollisionGroups(NO_COLLISIONS);
    this.collider = physics.addCollider(ball, this.body);
  }

  beforePhysics(delta: number) {
    this.toPlayer.subVectors(player.physicsPosition, this.position).setY(0);
    this.playerDistance = this.toPlayer.length();

    if (this.isUpright) this.startGait();
    this.updateProgress(delta);
    this.turnToPlayer(delta);
    this.swingColumns(delta);
    this.moveBody(delta);
    this.placeColumns();
  }

  private get isUpright() {
    const { gait, progress, lastTurn } = this;
    if (gait === "standing") return true;
    if (gait === "wheel")
      return progress >= lastTurn + GAITS.wheel.closingTurns;
    return progress >= 1;
  }

  private startGait() {
    this.gait = pickGait(this.playerDistance);
    this.progress = 0;
    this.lastTurn = Infinity;
    this.leadingSide *= -1;
    for (const column of this.columns) {
      column.angle = 0;
      // after a full turn rapier would spin the column all the way back
      column.body.setRotation(this.facing, true);
    }
  }

  private updateProgress(delta: number) {
    const { gait, isArriving } = this;
    const isRolling = gait === "wheel" && this.lastTurn === Infinity;
    if (isRolling && isArriving) this.lastTurn = Math.ceil(this.progress) + 1;

    const { arrivalPace, paceDamping, tempo } = config;
    const targetPace = isArriving ? arrivalPace : 1;
    this.pace = MathUtils.damp(this.pace, targetPace, paceDamping, delta);
    this.progress += tempo[gait] * this.pace * delta;
  }

  private get isArriving() {
    const { gait, playerDistance } = this;
    const { followDistance, wheelArrivalDistance } = config;
    if (gait === "wheel") return playerDistance < wheelArrivalDistance;
    return playerDistance < followDistance;
  }

  private turnToPlayer(delta: number) {
    const { toPlayer, facing, facingPlayer, pace } = this;
    if (this.gait === "standing") return;
    facingPlayer.setFromAxisAngle(UP, Math.atan2(toPlayer.x, toPlayer.z));
    facing.rotateTowards(facingPlayer, config.turnSpeed * pace * delta);
  }

  private swingColumns(delta: number) {
    const { columns } = this;
    const { liftDamping, speedDamping } = config;
    let push = 0;
    this.hipHeight = 0;

    for (let index = 0; index < columns.length; index++) {
      const column = columns[index];
      const angle = this.getAngle(index);
      const turnedAngle = angle - column.angle;
      const lift = this.getLift(index);
      column.angle = angle;
      column.lift = MathUtils.damp(column.lift, lift, liftDamping, delta);

      const reach = getReach(column, this.getHipToCenter(column));
      const isCarrying = reach > this.hipHeight;
      if (!isCarrying) continue;
      this.hipHeight = reach;
      push = turnedAngle * reach;
    }

    const pushSpeed = push / delta;
    this.speed = MathUtils.damp(this.speed, pushSpeed, speedDamping, delta);
  }

  private getAngle(index: number) {
    const { gait, progress, lastTurn, leadingSide } = this;
    if (gait === "wheel") {
      const turns = progress - GAITS.wheel.columnDelays[index];
      return MathUtils.clamp(turns, 0, lastTurn) * FULL_TURN;
    }
    const { columnSides, swingAngle } = GAITS[gait];
    const side = columnSides[index] * leadingSide;
    const isFirstHalf = progress < 0.5;
    const isPlanted = isFirstHalf ? side > 0 : side < 0;
    const plantedSwing = 1 - Math.abs(2 * progress - 1);
    const liftedSwing = Math.sin(progress * Math.PI);
    return side * swingAngle * (isPlanted ? plantedSwing : liftedSwing);
  }

  private getLift(index: number) {
    const { gait, progress, leadingSide, pace } = this;
    if (gait === "wheel") return 0;
    const side = GAITS[gait].columnSides[index] * leadingSide;
    const forwardSwing = -side * Math.cos(progress * Math.PI);
    return Math.max(0, forwardSwing) * config.stepHeight * pace;
  }

  private getHipToCenter({ halfExtents, lift }: TarsColumn) {
    const hipAboveCenter = GAITS[this.gait].hipHeight - 0.5;
    return hipAboveCenter * 2 * halfExtents.y - lift;
  }

  private moveBody(delta: number) {
    const { controller, collider, position, movement, facing } = this;
    const fallSpeed = controller.computedGrounded() ? 0 : config.fallSpeed;
    movement.set(0, -fallSpeed, this.speed).multiplyScalar(delta);
    movement.applyQuaternion(facing);
    const obstacles = QueryFilterFlags.ONLY_FIXED;
    controller.computeColliderMovement(collider, movement, obstacles);
    position.add(controller.computedMovement());
    this.body.setNextKinematicTranslation(position);
  }

  private placeColumns() {
    const { hip, facing, swing, columnPosition, columnRotation } = this;
    const { samples } = assets.resources.heightfield;
    hip.copy(this.position).setY(this.hipHeight);

    for (const column of this.columns) {
      const { body, sideOffset, angle } = column;
      swing.setFromAxisAngle(HIP_AXIS, angle);
      columnRotation.multiplyQuaternions(facing, swing);
      columnPosition.set(sideOffset, -this.getHipToCenter(column), 0);
      columnPosition.applyQuaternion(columnRotation).add(hip);
      columnPosition.y += getTerrainHeight(columnPosition, samples);
      body.setNextKinematicTranslation(columnPosition);
      body.setNextKinematicRotation(columnRotation);
    }
  }

  debug(parent: DebugFolder) {
    const folder = parent.addFolder({ title: "Movement", expanded: false });
    folder.addBinding(config, "followDistance", {
      label: "Follow distance",
      min: 4,
      max: 18,
    });
    folder.addBinding(config, "wheelDistance", {
      label: "Wheel distance",
      min: 45,
      max: 100,
    });
    folder.addBinding(config.tempo, "halves", {
      label: "Halves walk steps per second",
      min: 0.5,
      max: 4,
    });
    folder.addBinding(config.tempo, "crutches", {
      label: "Crutches walk steps per second",
      min: 0.5,
      max: 4,
    });
    folder.addBinding(config.tempo, "wheel", {
      label: "Wheel turns per second",
      min: 0.5,
      max: 3,
    });
    folder.addBinding(config, "stepHeight", {
      label: "Step height",
      min: 0,
      max: 1,
    });
  }
}

const pickGait = (playerDistance: number): Gait => {
  if (playerDistance > config.wheelDistance) return "wheel";
  if (playerDistance > config.crutchesDistance) return "crutches";
  if (playerDistance > config.followDistance) return "halves";
  return "standing";
};

const getReach = (column: TarsColumn, hipToCenter: number) => {
  const { halfExtents, angle } = column;
  const cosine = Math.cos(angle);
  const bottomReach = (hipToCenter + halfExtents.y) * cosine;
  const topReach = (hipToCenter - halfExtents.y) * cosine;
  const cornerReach = halfExtents.z * Math.abs(Math.sin(angle));
  return Math.max(bottomReach, topReach) + cornerReach;
};
