import { type Box3, HalfFloatType, Vector2, Vector3 } from "three";
import {
  float,
  Fn,
  If,
  instanceIndex,
  instancedArray,
  ivec2,
  Return,
  texture,
  textureStore,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import {
  type Node,
  type StorageBufferNode,
  StorageTexture,
} from "three/webgpu";

import { player } from "../player/Player";
import { realmConfig } from "../realmConfig";
import { uGameDeltaTimeInSeconds } from "../../engine/loop/gameTime";
import { renderDevice } from "../../engine/render/RenderDevice";
import { assets } from "../../engine/assets/Assets";

const STEP_SECONDS = 1 / 60;
const MAX_STEPS_PER_FRAME = 4;
const LIFETIMES_UNTIL_CALM = 3;
const SPLASH_RADIUS = 0.3;

export const rippleSettings = {
  strength: 0.12,
  speed: 1.8,
  lifetime: 3,
  splashStrength: 1,
};

export const rippleUniforms = {
  uPlayerPosition: uniform(new Vector3()),
  uPlayerRadius: uniform(0),
};

export class WaterRipples {
  private grid;
  private heights;
  private steps;
  private readonly cells;
  private output;
  private previousPlayerPosition = uniform(new Vector3());
  private playerDisplacementPerStep = uniform(0);
  private splashPosition = uniform(new Vector3());
  private splashDisplacementPerStep = uniform(0);
  private stiffness = uniform(0);
  private damping = uniform(1);
  private isClearing = uniform(false);
  private hasWaves = uniform(false);
  private unsteppedSeconds = 0;
  private activeSeconds = 0;
  private pendingSplashStrength = 0;
  private readIndex = 0;

  constructor(lakeBounds: Box3) {
    const grid = createLakeGrid(lakeBounds);
    this.grid = grid;
    const first = createHeightTexture(grid.width, grid.height);
    const second = createHeightTexture(grid.width, grid.height);
    this.heights = [first, second];
    this.output = texture(first);
    this.cells = instancedArray(grid.cells, "uint").toReadOnly();
    this.steps = [
      this.createStep(this.cells, first, second),
      this.createStep(this.cells, second, first),
    ];
  }

  private createStep(
    cells: StorageBufferNode<"uint">,
    read: StorageTexture,
    write: StorageTexture,
  ) {
    const { cellSize, cells: wetCells, origin, width, waterY } = this.grid;
    const history = texture(read);
    const step = Fn(() => {
      const cellIndex = cells.element(instanceIndex).toVar();
      const column = cellIndex.mod(width).toInt();
      const row = cellIndex.div(width).toInt();
      const cell = ivec2(column, row).toVar();
      If(this.isClearing, () => {
        const calmState = vec4(0);
        textureStore(write, cell, calmState).toWriteOnly();
        Return();
      });
      const heights = history.load(cell).rg.toVar();
      const height = heights.x;
      const previousHeight = heights.y;
      const westOffset = ivec2(-1, 0);
      const eastOffset = ivec2(1, 0);
      const northOffset = ivec2(0, -1);
      const southOffset = ivec2(0, 1);
      const westCell = cell.add(westOffset);
      const eastCell = cell.add(eastOffset);
      const northCell = cell.add(northOffset);
      const southCell = cell.add(southOffset);
      const westHeight = history.load(westCell).r;
      const eastHeight = history.load(eastCell).r;
      const northHeight = history.load(northCell).r;
      const southHeight = history.load(southCell).r;
      const neighborHeights = westHeight
        .add(eastHeight)
        .add(northHeight)
        .add(southHeight);
      const centerHeights = height.mul(4);
      const laplacian = neighborHeights.sub(centerHeights);

      const gridOrigin = vec2(origin.x, origin.y);
      const cellCenter = vec2(cell).add(0.5);
      const cellPosition = cellCenter.mul(cellSize).add(gridOrigin);
      const surfaceY = float(waterY);
      const { uPlayerPosition, uPlayerRadius } = rippleUniforms;
      const playerDepth = getSubmergedDepth(
        cellPosition,
        uPlayerPosition,
        uPlayerRadius,
        surfaceY,
      );
      const previousPlayerDepth = getSubmergedDepth(
        cellPosition,
        this.previousPlayerPosition,
        uPlayerRadius,
        surfaceY,
      );
      const playerDisplacement = playerDepth
        .sub(previousPlayerDepth)
        .mul(this.playerDisplacementPerStep);
      const splashRadius = float(SPLASH_RADIUS);
      const splashDepth = getSubmergedDepth(
        cellPosition,
        this.splashPosition,
        splashRadius,
        surfaceY,
      );
      const splashDisplacement = splashDepth.mul(
        this.splashDisplacementPerStep,
      );
      const displacement = playerDisplacement.add(splashDisplacement);

      const waveForce = laplacian.mul(this.stiffness);
      const nextHeight = height
        .mul(2)
        .sub(previousHeight)
        .add(waveForce)
        .sub(displacement)
        .mul(this.damping);
      const slopeX = westHeight.sub(eastHeight);
      const slopeZ = southHeight.sub(northHeight);
      const slope = vec2(slopeX, slopeZ).div(2 * cellSize);
      const nextState = vec4(nextHeight, height, slope);
      textureStore(write, cell, nextState).toWriteOnly();
    })().compute(wetCells.length);
    step.name = "Lake ripple simulation";
    return step;
  }

  sampleSlope = Fn<[worldXZ: Node<"vec2">], Node<"vec2">>(([worldXZ]) => {
    const uv = this.getGridUv(worldXZ);
    const slope = vec2(0).toVar();
    If(this.hasWaves, () => {
      const baseLevel = float(0);
      const rippleSlope = this.output.sample(uv).level(baseLevel).ba;
      slope.assign(rippleSlope);
    });
    return slope;
  });

  sampleHeight = Fn<[worldXZ: Node<"vec2">], Node<"float">>(([worldXZ]) => {
    const uv = this.getGridUv(worldXZ);
    const baseLevel = float(0);
    return this.output.sample(uv).level(baseLevel).r;
  });

  trackPlayer() {
    const delta = uGameDeltaTimeInSeconds.value;
    const wavesFadeSeconds = rippleSettings.lifetime * LIFETIMES_UNTIL_CALM;
    this.activeSeconds = player.isInWater
      ? wavesFadeSeconds
      : Math.max(0, this.activeSeconds - delta);
    const isActive = this.activeSeconds > 0;
    this.unsteppedSeconds = isActive ? this.unsteppedSeconds + delta : 0;
  }

  getIsRippling = () => this.activeSeconds > 0 || this.hasWaves.value;

  splash(position: Vector3) {
    const { x, z } = position;
    this.splashPosition.value.set(x, this.grid.waterY, z);
    this.pendingSplashStrength = rippleSettings.splashStrength;
    const wavesFadeSeconds = rippleSettings.lifetime * LIFETIMES_UNTIL_CALM;
    this.activeSeconds = Math.max(this.activeSeconds, wavesFadeSeconds);
  }

  compileAsync = () => renderDevice.renderer.compileComputeAsync(this.steps);

  render = () => {
    const isActive = this.activeSeconds > 0;
    if (!isActive) {
      this.isClearing.value = true;
      this.hasWaves.value = false;
      this.runStep();
      return;
    }

    const dueSteps = Math.floor(this.unsteppedSeconds / STEP_SECONDS);
    const stepCount = Math.min(dueSteps, MAX_STEPS_PER_FRAME);
    if (stepCount === 0) return;
    const leftoverSeconds = this.unsteppedSeconds - stepCount * STEP_SECONDS;
    this.unsteppedSeconds = Math.min(leftoverSeconds, STEP_SECONDS);

    const { strength, speed, lifetime } = rippleSettings;
    const cellsPerStep = (speed * STEP_SECONDS) / this.grid.cellSize;
    this.stiffness.value = cellsPerStep ** 2;
    this.damping.value = Math.exp(-STEP_SECONDS / lifetime);
    this.playerDisplacementPerStep.value = strength / stepCount;
    this.splashDisplacementPerStep.value =
      this.pendingSplashStrength / stepCount;
    this.pendingSplashStrength = 0;
    this.isClearing.value = false;
    this.hasWaves.value = true;
    for (let step = 0; step < stepCount; step++) this.runStep();
    this.previousPlayerPosition.value.copy(
      rippleUniforms.uPlayerPosition.value,
    );
  };

  private getGridUv = Fn<[worldXZ: Node<"vec2">], Node<"vec2">>(([worldXZ]) => {
    const { origin, size } = this.grid;
    const gridOrigin = vec2(origin.x, origin.y);
    const gridSize = vec2(size.x, size.y);
    return worldXZ.sub(gridOrigin).div(gridSize);
  });

  private runStep() {
    renderDevice.renderer.compute(this.steps[this.readIndex]);
    this.readIndex = 1 - this.readIndex;
    this.output.value = this.heights[this.readIndex];
  }
}

export const isWaterAt = (x: number, z: number) => {
  const { HALF_MAP_SIZE, MAP_SIZE } = realmConfig;
  const { waterMaskResolution: size } = assets.resources;
  const column = Math.floor(((x + HALF_MAP_SIZE) / MAP_SIZE) * size);
  const row = Math.floor(((z + HALF_MAP_SIZE) / MAP_SIZE) * size);
  return isWet(column, row);
};

const isWet = (column: number, row: number) => {
  const { waterMaskResolution: size, waterMask: bits } = assets.resources;
  if (column < 0 || row < 0 || column >= size || row >= size) return false;
  const index = row * size + column;
  return (bits[index >> 3] & (1 << (index & 7))) !== 0;
};

const createLakeGrid = ({ min, max }: Box3) => {
  const { MAP_SIZE, HALF_MAP_SIZE } = realmConfig;
  const cellSize = MAP_SIZE / assets.resources.waterMaskResolution;
  // dry border keeps every wet cell's four neighbor coordinates in bounds
  const startX = Math.floor((min.x + HALF_MAP_SIZE) / cellSize) - 1;
  const startZ = Math.floor((min.z + HALF_MAP_SIZE) / cellSize) - 1;
  const width = Math.ceil((max.x + HALF_MAP_SIZE) / cellSize) - startX + 1;
  const height = Math.ceil((max.z + HALF_MAP_SIZE) / cellSize) - startZ + 1;
  const cells: number[] = [];
  for (let cell = 0; cell < width * height; cell++) {
    const x = cell % width;
    const z = Math.floor(cell / width);
    const isBorder = x === 0 || z === 0 || x === width - 1 || z === height - 1;
    if (isBorder || !isWet(startX + x, startZ + z)) continue;
    cells.push(cell);
  }
  return {
    cells: new Uint32Array(cells),
    waterY: min.y,
    cellSize,
    width,
    height,
    origin: new Vector2(
      startX * cellSize - HALF_MAP_SIZE,
      startZ * cellSize - HALF_MAP_SIZE,
    ),
    size: new Vector2(width * cellSize, height * cellSize),
  };
};

const createHeightTexture = (width: number, height: number) => {
  const result = new StorageTexture(width, height);
  result.type = HalfFloatType;
  result.generateMipmaps = false;
  result.needsUpdate = true;
  return result;
};

const getSubmergedDepth = Fn<
  [
    cellPosition: Node<"vec2">,
    bodyPosition: Node<"vec3">,
    bodyRadius: Node<"float">,
    waterY: Node<"float">,
  ],
  Node<"float">
>(([cellPosition, bodyPosition, bodyRadius, waterY]) => {
  const offset = cellPosition.sub(bodyPosition.xz);
  const distanceSquared = offset.dot(offset);
  const radiusSquared = bodyRadius.mul(bodyRadius);
  const halfHeightAtCell = radiusSquared.sub(distanceSquared).max(0).sqrt();
  const bottom = bodyPosition.y.sub(halfHeightAtCell);
  const top = bodyPosition.y.add(halfHeightAtCell).min(waterY);
  return top.sub(bottom).max(0);
});
