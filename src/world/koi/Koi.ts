import type { Stage } from "../../engine/render/Stage";
import type { Assets } from "../../engine/assets/Assets";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import { InstancedMesh, MathUtils, Object3D, Sphere, Vector3 } from "three";

import { config } from "./koiConfig";
import { debugKoi } from "./koiDebug";
import { KoiMaterial } from "./KoiMaterial";
import {
  steerFish,
  type Fish,
  type KoiLake,
  type KoiLakeField,
} from "./koiSteering";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";

const {
  FISH_COUNT,
  SIZES,
  CRUISE_SPEED,
  FLEE_SPEED,
  MIN_CALM_HEIGHT_RATIO,
  MAX_CALM_HEIGHT_RATIO,
  SPAWN_CLEARANCE,
  SPAWN_SPACING,
  SPAWN_SEED,
  CRUISE_BEAT_RATE,
  BEAT_RATE_PER_SPEED,
  CRUISE_SWING,
  FLEE_SWING,
} = config;

const HEADER_LENGTH = 6;

export class Koi {
  private readonly disposers: VoidFunction[] = [];

  private lake: KoiLake;
  private mesh: InstancedMesh;
  private material: KoiMaterial;

  constructor(assets: Assets, stage: Stage, debugPanel: DebugPanel) {
    const { koiModel, koiLakeField } = assets.resources;
    const { geometry } = assets.getMesh("koi", koiModel);
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    if (!bounds) throw new Error("Koi has no bounding box");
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

    const material = new KoiMaterial(
      atmosphere,
      assets.resources.koiDiffuse,
      bounds.max.z,
      bodyLength,
    );
    this.disposers.push(material.dispose.bind(material));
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
    this.disposers.push(mesh.removeFromParent.bind(mesh));
    this.disposers.push(mesh.dispose.bind(mesh));
    const shadow = shadowCasters.add(mesh, { isDynamic: true });
    this.disposers.push(shadow.remove);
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
    this.lake = { fishes, field };
    this.layFishes();

    const folder = debugKoi(debugPanel);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  update(delta: number, playerPosition: Vector3) {
    const { lake, material } = this;
    const { fishes } = lake;
    for (let index = 0; index < fishes.length; index++) {
      const fish = fishes[index];
      steerFish(fish, lake, playerPosition, delta);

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
}

const findSpawnCells = (field: KoiLakeField) => {
  const { columns, rows, values } = field;
  const cellCount = columns * rows;
  const spawnCells: number[] = [];
  for (let attempt = 0; attempt < cellCount; attempt++) {
    const cell = Math.floor(MathUtils.seededRandom() * cellCount);
    const isOpenWater = values[cell * 2] >= SPAWN_CLEARANCE;
    if (!isOpenWater) continue;
    const column = cell % columns;
    const row = Math.floor(cell / columns);
    let isCrowded = false;
    for (const other of spawnCells) {
      const otherColumn = other % columns;
      const otherRow = Math.floor(other / columns);
      const distance =
        Math.hypot(column - otherColumn, row - otherRow) * field.cellSize;
      if (distance >= SPAWN_SPACING) continue;
      isCrowded = true;
      break;
    }
    if (isCrowded) continue;
    spawnCells.push(cell);
    if (spawnCells.length === FISH_COUNT) return spawnCells;
  }
  throw new Error("Not enough open water to spawn every koi");
};
