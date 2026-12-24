import {
  Box3,
  InstancedMesh,
  MathUtils,
  Object3D,
  Sphere,
  Vector3,
} from "three";
import {
  float,
  instanceIndex,
  positionGeometry,
  positionLocal,
  sin,
  texture,
  uniform,
  uniformArray,
  uv,
} from "three/tsl";
import { player } from "../player/Player";
import { uGameDeltaTimeInSeconds } from "../../engine/time/gameTime";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const FISH_COUNT = 5;
const SIZES = [2.3, 2.65, 3, 1.6, 1.95];
const COLORING_COUNT = 3;
const HEADER_LENGTH = 6;
const DISTANCE_CHANNEL = 0;
const FLOOR_CHANNEL = 1;

// swim
const CRUISE_SPEED = 0.5;
const FLEE_SPEED = 6;
const CRUISE_RESPONSE = 0.8;
const FLEE_RESPONSE = 2.5;
const FLEE_RADIUS = 6;
const FLEE_DURATION = 3;
const TURN_RADIUS = 1.2;
const TURN_CORRECTION_DISTANCE = 0.33;
const TURN_EASE_DISTANCE = 0.125;
const WANDER_TURN = 0.06;
const WANDER_RATE = 0.35;
const FLEE_WANDER_WEIGHT = 0.3;
const FLEE_FADE_RADII = 2;
const SEPARATION_RADIUS = 3.5;
const SEPARATION_STRENGTH = 2;
const SEPARATION_DEPTH_PUSH = 2;
const AVOID_DISTANCE = 3;
const AVOID_DISTANCE_PER_SPEED = 0.5;
const AVOID_STRENGTH = 3;
const DEPTH_RESPONSE = 2;
const DEPTH_LOOK_AHEAD = 0.6;

// spawn
const MIN_CALM_HEIGHT_RATIO = 0.3;
const MAX_CALM_HEIGHT_RATIO = 0.8;
const SPAWN_CLEARANCE = 3;
const SPAWN_SPACING = 8;
const SPAWN_SEED = 7;

// body wave
const CRUISE_BEAT_RATE = 2.5;
const BEAT_RATE_PER_SPEED = 2;
const BODY_WAVE = 3.5;
const CRUISE_SWING = 0.07;
const FLEE_SWING = 0.12;

const uniforms = {
  uDiffuseScale: uniform(2.5),
};

const heading = new Vector3();
const steering = new Vector3();
const awayFromPlayer = new Vector3();
const awayFromFish = new Vector3();
const ahead = new Vector3();
const gradientSample = new Vector3();
const fieldGradient = new Vector3();

export class Koi {
  private lake: KoiLake;
  private mesh: InstancedMesh;
  private material: KoiMaterial;

  constructor() {
    const { koiModel, koiLakeField } = assets.resources;
    const { geometry } = assets.getMesh("koi", koiModel);
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox ?? new Box3();
    const bodyLength = bounds.max.z - bounds.min.z;

    const { buffer, byteOffset, byteLength } = koiLakeField;
    const fieldFloats = new Float32Array(buffer, byteOffset, byteLength / 4);
    const [originX, originZ, cellSize, columns, rows, swimCeiling] =
      fieldFloats;
    const field = {
      originX,
      originZ,
      cellSize,
      columns,
      rows,
      swimCeiling,
      values: fieldFloats.subarray(HEADER_LENGTH),
    };

    const material = new KoiMaterial(bounds.max.z, bodyLength);
    const mesh = new InstancedMesh(geometry, material, FISH_COUNT);
    mesh.name = "koi";
    const fieldWidth = (columns - 1) * cellSize;
    const fieldDepth = (rows - 1) * cellSize;
    const largestSize = Math.max(...SIZES);
    const lakeCenter = new Vector3(
      originX + fieldWidth / 2,
      swimCeiling,
      originZ + fieldDepth / 2,
    );
    const lakeRadius =
      Math.hypot(fieldWidth, fieldDepth) / 2 + largestSize * bodyLength;
    mesh.boundingSphere = new Sphere(lakeCenter, lakeRadius);
    stage.mainScene.add(mesh);
    shadowCasters.add(mesh);
    this.mesh = mesh;
    this.material = material;

    MathUtils.seededRandom(SPAWN_SEED);
    const spawnCells = findSpawnCells(field);
    const fishes: Fish[] = [];
    for (const [index, cell] of spawnCells.entries()) {
      const body = new Object3D();
      body.scale.setScalar(SIZES[index % SIZES.length]);

      const calmHeightRatio = MathUtils.lerp(
        MIN_CALM_HEIGHT_RATIO,
        MAX_CALM_HEIGHT_RATIO,
        MathUtils.seededRandom(),
      );
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      const swimFloor = field.values[cell * 2 + 1];
      body.position.set(
        originX + column * cellSize,
        MathUtils.lerp(swimFloor, swimCeiling, calmHeightRatio),
        originZ + row * cellSize,
      );
      const yaw = MathUtils.seededRandom() * Math.PI * 2;
      body.rotation.y = yaw;

      fishes.push({
        body,
        speed: CRUISE_SPEED,
        yaw,
        turnRate: 0,
        fleeTime: 0,
        wanderTime: 0,
        wanderPhase: MathUtils.seededRandom() * Math.PI * 2,
        calmHeightRatio,
      });
    }
    mesh.count = fishes.length;
    this.lake = { fishes, field };
    this.layFishes();

    this.debug();
  }

  update() {
    const delta = uGameDeltaTimeInSeconds.value;
    const { lake, material } = this;
    const { fishes } = lake;
    for (let index = 0; index < fishes.length; index++) {
      const fish = fishes[index];
      steerFish(fish, lake);

      const { body, speed, turnRate } = fish;
      const turnSpeed = Math.max(speed, CRUISE_SPEED);
      const beatRate = CRUISE_BEAT_RATE + speed * BEAT_RATE_PER_SPEED;
      material.swimPhases[index] += beatRate * delta;
      const effort = MathUtils.clamp(
        (speed - CRUISE_SPEED) / (FLEE_SPEED - CRUISE_SPEED),
        0,
        1,
      );
      material.swings[index] = MathUtils.lerp(CRUISE_SWING, FLEE_SWING, effort);
      material.curvatures[index] = (turnRate / turnSpeed) * body.scale.x;
    }
    this.layFishes();
  }

  private layFishes() {
    const { mesh, lake, material } = this;
    const { fishes } = lake;
    for (let index = 0; index < fishes.length; index++) {
      const { body } = fishes[index];
      body.updateMatrix();
      mesh.setMatrixAt(index, body.matrix);
      material.sides[index].setFromMatrixColumn(body.matrix, 0);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Koi",
      expanded: false,
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
    });
  }
}

// cells run row by row along x, each holds the signed distance to the nearest
// rock or water too shallow to swim, then the lowest height a koi swims at
type KoiLakeField = {
  originX: number;
  originZ: number;
  cellSize: number;
  columns: number;
  rows: number;
  swimCeiling: number;
  values: Float32Array;
};

type Fish = {
  body: Object3D;
  speed: number;
  yaw: number;
  turnRate: number;
  fleeTime: number;
  wanderTime: number;
  wanderPhase: number;
  calmHeightRatio: number;
};

type KoiLake = {
  fishes: Fish[];
  field: KoiLakeField;
};

class KoiMaterial extends RevoLambertMaterial {
  readonly swimPhases: number[] = new Array(FISH_COUNT).fill(0);
  readonly swings: number[] = new Array(FISH_COUNT).fill(CRUISE_SWING);
  readonly curvatures: number[] = new Array(FISH_COUNT).fill(0);
  readonly sides: Vector3[] = [];

  constructor(headZ: number, bodyLength: number) {
    super();
    for (let index = 0; index < FISH_COUNT; index++)
      this.sides.push(new Vector3());
    const coloringLayer = instanceIndex.mod(COLORING_COUNT);
    const coloring = texture(assets.resources.koiDiffuse, uv());
    const diffuse = coloring.depth(coloringLayer);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const swimPhase = uniformArray<"float">(this.swimPhases, "float").element(
      instanceIndex,
    );
    const swingAmount = uniformArray<"float">(this.swings, "float").element(
      instanceIndex,
    );
    const curvature = uniformArray<"float">(this.curvatures, "float").element(
      instanceIndex,
    );
    const side = uniformArray<"vec3">(this.sides, "vec3").element(
      instanceIndex,
    );

    const tailward = float(headZ).sub(positionGeometry.z).div(bodyLength);
    const swing = sin(swimPhase.sub(tailward.mul(BODY_WAVE)))
      .mul(tailward.mul(tailward))
      .mul(swingAmount);
    const bend = positionGeometry.z
      .mul(positionGeometry.z)
      .mul(curvature)
      .mul(0.5);
    const sideOffset = side.mul(swing.add(bend));
    this.positionNode = positionLocal.add(sideOffset);
  }
}

const findSpawnCells = (field: KoiLakeField) => {
  const { columns, rows, values } = field;
  const cellCount = columns * rows;
  const spawnCells: number[] = [];
  for (let attempt = 0; attempt < cellCount; attempt++) {
    const cell = Math.floor(MathUtils.seededRandom() * cellCount);
    const isOpenWater = values[cell * 2] >= SPAWN_CLEARANCE;
    if (!isOpenWater) continue;
    if (isCrowded(field, cell, spawnCells)) continue;
    spawnCells.push(cell);
    if (spawnCells.length === FISH_COUNT) return spawnCells;
  }
  return spawnCells;
};

const isCrowded = (field: KoiLakeField, cell: number, spawnCells: number[]) => {
  const { columns, cellSize } = field;
  const column = cell % columns;
  const row = Math.floor(cell / columns);
  for (const other of spawnCells) {
    const otherColumn = other % columns;
    const otherRow = Math.floor(other / columns);
    const distance = Math.hypot(column - otherColumn, row - otherRow);
    if (distance * cellSize < SPAWN_SPACING) return true;
  }
  return false;
};

const steerFish = (fish: Fish, lake: KoiLake) => {
  const delta = uGameDeltaTimeInSeconds.value;
  const { body } = fish;
  const { position } = body;
  const { fishes, field } = lake;

  const isPlayerNear =
    position.distanceToSquared(player.position) < FLEE_RADIUS ** 2;
  fish.fleeTime = isPlayerNear
    ? FLEE_DURATION
    : Math.max(0, fish.fleeTime - delta);
  const isFleeing = fish.fleeTime > 0;
  const fleeRemaining = fish.fleeTime / FLEE_DURATION;
  fish.speed = MathUtils.damp(
    fish.speed,
    MathUtils.lerp(CRUISE_SPEED, FLEE_SPEED, fleeRemaining),
    isFleeing ? FLEE_RESPONSE : CRUISE_RESPONSE,
    delta,
  );

  fish.wanderTime += delta;
  const wanderAngle = fish.wanderTime * WANDER_RATE + fish.wanderPhase;
  const wanderBend =
    Math.sin(wanderAngle) + 0.6 * Math.sin(wanderAngle * 0.37 + 2);
  const wanderYaw = fish.yaw + WANDER_TURN * wanderBend;
  steering.set(Math.sin(wanderYaw), 0, Math.cos(wanderYaw));

  if (isFleeing) {
    awayFromPlayer.subVectors(position, player.position).setY(0);
    const threat = MathUtils.clamp(
      1 - awayFromPlayer.length() / (FLEE_RADIUS * FLEE_FADE_RADII),
      0,
      1,
    );
    steering
      .multiplyScalar(FLEE_WANDER_WEIGHT)
      .addScaledVector(awayFromPlayer.normalize(), threat);
  }

  let depthSeparation = 0;
  for (const other of fishes) {
    if (other === fish) continue;
    awayFromFish.subVectors(position, other.body.position);
    const distance = awayFromFish.length();
    const isClose = distance < SEPARATION_RADIUS && distance > 0;
    if (!isClose) continue;
    const separationWeight = (1 - distance / SEPARATION_RADIUS) / distance;
    depthSeparation +=
      awayFromFish.y * separationWeight * SEPARATION_DEPTH_PUSH;
    awayFromFish.setY(0);
    steering.addScaledVector(
      awayFromFish,
      separationWeight * SEPARATION_STRENGTH,
    );
  }

  const avoidDistance = AVOID_DISTANCE + fish.speed * AVOID_DISTANCE_PER_SPEED;
  const obstacleDistance = sampleLakeField(field, position, DISTANCE_CHANNEL);
  const closeness = MathUtils.clamp(1 - obstacleDistance / avoidDistance, 0, 1);
  const isNearObstacle = closeness > 0;
  if (isNearObstacle) {
    const gradient = getFieldGradient(field, position);
    const avoidWeight = closeness * closeness;
    steering.normalize();
    const intoObstacle = Math.min(0, steering.dot(gradient));
    steering.addScaledVector(
      gradient,
      -intoObstacle * Math.min(1, avoidWeight * 2),
    );
    steering.addScaledVector(gradient, avoidWeight * AVOID_STRENGTH);
  }
  steering.normalize();

  const steeringYaw = Math.atan2(steering.x, steering.z);
  const yawToSteering =
    MathUtils.euclideanModulo(steeringYaw - fish.yaw + Math.PI, Math.PI * 2) -
    Math.PI;
  const isSteeringBehind = Math.abs(yawToSteering) > Math.PI * 0.85;
  const turnSide = Math.sign(fish.turnRate) || 1;
  const yawError = isSteeringBehind
    ? turnSide * Math.abs(yawToSteering)
    : yawToSteering;
  const turnSpeed = Math.max(fish.speed, CRUISE_SPEED);
  const maxTurnRate = turnSpeed / TURN_RADIUS;
  const targetTurnRate = MathUtils.clamp(
    (yawError * turnSpeed) / TURN_CORRECTION_DISTANCE,
    -maxTurnRate,
    maxTurnRate,
  );
  fish.turnRate = MathUtils.damp(
    fish.turnRate,
    targetTurnRate,
    turnSpeed / TURN_EASE_DISTANCE,
    delta,
  );
  fish.yaw += fish.turnRate * delta;
  body.rotation.y = fish.yaw;

  heading.set(Math.sin(fish.yaw), 0, Math.cos(fish.yaw));
  position.addScaledVector(heading, fish.speed * delta);

  ahead.copy(position).addScaledVector(heading, fish.speed * DEPTH_LOOK_AHEAD);
  const swimFloor = Math.max(
    sampleLakeField(field, position, FLOOR_CHANNEL),
    sampleLakeField(field, ahead, FLOOR_CHANNEL),
  );
  const calmHeight = MathUtils.lerp(
    swimFloor,
    field.swimCeiling,
    fish.calmHeightRatio,
  );
  const preferredHeight = isFleeing ? swimFloor : calmHeight;
  const targetHeight = MathUtils.clamp(
    preferredHeight + depthSeparation,
    swimFloor,
    field.swimCeiling,
  );
  position.y = MathUtils.damp(position.y, targetHeight, DEPTH_RESPONSE, delta);
};

const sampleLakeField = (
  field: KoiLakeField,
  point: Vector3,
  channel: number,
) => {
  const { originX, originZ, cellSize, columns, rows, values } = field;
  const gridX = MathUtils.clamp(
    (point.x - originX) / cellSize,
    0,
    columns - 1.0001,
  );
  const gridZ = MathUtils.clamp(
    (point.z - originZ) / cellSize,
    0,
    rows - 1.0001,
  );
  const column = Math.floor(gridX);
  const row = Math.floor(gridZ);
  const index = (row * columns + column) * 2 + channel;
  const rowStride = columns * 2;
  const near = MathUtils.lerp(values[index], values[index + 2], gridX - column);
  const far = MathUtils.lerp(
    values[index + rowStride],
    values[index + rowStride + 2],
    gridX - column,
  );
  return MathUtils.lerp(near, far, gridZ - row);
};

const getFieldGradient = (field: KoiLakeField, point: Vector3) => {
  const step = field.cellSize / 2;
  gradientSample.copy(point).setX(point.x - step);
  const left = sampleLakeField(field, gradientSample, DISTANCE_CHANNEL);
  gradientSample.setX(point.x + step);
  const right = sampleLakeField(field, gradientSample, DISTANCE_CHANNEL);
  gradientSample.setX(point.x).setZ(point.z - step);
  const back = sampleLakeField(field, gradientSample, DISTANCE_CHANNEL);
  gradientSample.setZ(point.z + step);
  const front = sampleLakeField(field, gradientSample, DISTANCE_CHANNEL);
  return fieldGradient.set(right - left, 0, front - back).normalize();
};
