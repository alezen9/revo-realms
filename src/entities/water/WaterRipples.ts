import { type Box3, HalfFloatType, Vector2, Vector3 } from "three";
import {
  float,
  Fn,
  If,
  int,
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
import { assets, graphics } from "../../systems";
import { realmConfig } from "../realmConfig";
import { rippleConfig } from "./waterConfig";

const STEP_SECONDS = 1 / 60;
const MAX_STEPS_PER_FRAME = 4;
const LIFETIMES_UNTIL_CALM = 3;

const WEST = 1;
const EAST = 2;
const NORTH = 4;
const SOUTH = 8;

const isWet = (bits: Uint8Array, size: number, x: number, z: number) => {
  if (x < 0 || z < 0 || x >= size || z >= size) return false;
  const index = z * size + x;
  return (bits[index >> 3] & (1 << (index & 7))) !== 0;
};

const createLakeGrid = ({ min, max }: Box3) => {
  const { MAP_SIZE, HALF_MAP_SIZE } = realmConfig;
  const bits = assets.resources.waterMask;
  const size = Math.sqrt(bits.length * 8);
  if (!Number.isInteger(size)) throw new Error("Water mask must be square");
  const cellSize = MAP_SIZE / size;
  // dry border keeps every wet cell's four neighbor coordinates in bounds
  const startX = Math.floor((min.x + HALF_MAP_SIZE) / cellSize) - 1;
  const startZ = Math.floor((min.z + HALF_MAP_SIZE) / cellSize) - 1;
  const width = Math.ceil((max.x + HALF_MAP_SIZE) / cellSize) - startX + 1;
  const height = Math.ceil((max.z + HALF_MAP_SIZE) / cellSize) - startZ + 1;
  const cells: number[] = [];
  for (let z = 1; z < height - 1; z++) {
    for (let x = 1; x < width - 1; x++) {
      const mapX = startX + x;
      const mapZ = startZ + z;
      if (!isWet(bits, size, mapX, mapZ)) continue;
      let flags = 0;
      if (x > 1 && isWet(bits, size, mapX - 1, mapZ)) flags |= WEST;
      if (x < width - 2 && isWet(bits, size, mapX + 1, mapZ)) flags |= EAST;
      if (z > 1 && isWet(bits, size, mapX, mapZ - 1)) flags |= NORTH;
      if (z < height - 2 && isWet(bits, size, mapX, mapZ + 1)) flags |= SOUTH;
      cells.push(((z * width + x) << 4) | flags);
    }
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
    playerPosition: Node<"vec3">,
    playerRadius: Node<"float">,
    waterY: Node<"float">,
  ],
  Node<"float">
>(([cellPosition, playerPosition, playerRadius, waterY]) => {
  const offset = cellPosition.sub(playerPosition.xz);
  const distanceSquared = offset.dot(offset);
  const radiusSquared = playerRadius.mul(playerRadius);
  const halfHeightAtCell = radiusSquared.sub(distanceSquared).max(0).sqrt();
  const bottom = playerPosition.y.sub(halfHeightAtCell);
  const top = playerPosition.y.add(halfHeightAtCell).min(waterY);
  return top.sub(bottom).max(0);
});

export class WaterRipples {
  private grid;
  private heights;
  private steps;
  private output;
  private playerPosition = uniform(new Vector3());
  private previousPlayerPosition = uniform(new Vector3());
  private playerRadius = uniform(0);
  private displacementPerStep = uniform(0);
  private stiffness = uniform(0);
  private damping = uniform(1);
  private isClearing = uniform(false);
  private hasWaves = uniform(false);
  private unsteppedSeconds = 0;
  private activeSeconds = 0;
  private readIndex = 0;

  constructor(lakeBounds: Box3) {
    const grid = createLakeGrid(lakeBounds);
    this.grid = grid;
    const first = createHeightTexture(grid.width, grid.height);
    const second = createHeightTexture(grid.width, grid.height);
    this.heights = [first, second];
    this.output = texture(first);
    const cells = instancedArray(grid.cells, "uint").toReadOnly();
    this.steps = [
      this.createStep(cells, first, second),
      this.createStep(cells, second, first),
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
      const packed = cells.element(instanceIndex).toVar();
      const index = packed.shiftRight(4).toVar();
      const cell = ivec2(int(index.mod(width)), int(index.div(width))).toVar();
      If(this.isClearing, () => {
        textureStore(write, cell, vec4(0)).toWriteOnly();
        Return();
      });
      const heights = history.load(cell).rg.toVar();
      const height = heights.x;
      const previousHeight = heights.y;
      const isWestWet = packed.bitAnd(WEST).notEqual(0);
      const isEastWet = packed.bitAnd(EAST).notEqual(0);
      const isNorthWet = packed.bitAnd(NORTH).notEqual(0);
      const isSouthWet = packed.bitAnd(SOUTH).notEqual(0);
      const westHeight = isWestWet.select(
        history.load(cell.add(ivec2(-1, 0))).r,
        height,
      );
      const eastHeight = isEastWet.select(
        history.load(cell.add(ivec2(1, 0))).r,
        height,
      );
      const northHeight = isNorthWet.select(
        history.load(cell.add(ivec2(0, -1))).r,
        height,
      );
      const southHeight = isSouthWet.select(
        history.load(cell.add(ivec2(0, 1))).r,
        height,
      );
      const laplacian = westHeight
        .add(eastHeight)
        .add(northHeight)
        .add(southHeight)
        .sub(height.mul(4));

      const cellPosition = vec2(cell)
        .add(0.5)
        .mul(cellSize)
        .add(vec2(origin.x, origin.y));
      const surfaceY = float(waterY);
      const playerDepth = getSubmergedDepth(
        cellPosition,
        this.playerPosition,
        this.playerRadius,
        surfaceY,
      );
      const previousPlayerDepth = getSubmergedDepth(
        cellPosition,
        this.previousPlayerPosition,
        this.playerRadius,
        surfaceY,
      );
      const displacement = playerDepth
        .sub(previousPlayerDepth)
        .mul(this.displacementPerStep);

      const nextHeight = height
        .mul(2)
        .sub(previousHeight)
        .add(laplacian.mul(this.stiffness))
        .sub(displacement)
        .mul(this.damping);
      const slope = vec2(
        westHeight.sub(eastHeight),
        southHeight.sub(northHeight),
      ).div(2 * cellSize);
      textureStore(write, cell, vec4(nextHeight, height, slope)).toWriteOnly();
    })().compute(wetCells.length);
    step.name = "Lake ripple simulation";
    return step;
  }

  sampleSlope(worldXZ: Node<"vec2">) {
    const { origin, size } = this.grid;
    const uv = worldXZ.sub(vec2(origin.x, origin.y)).div(vec2(size.x, size.y));
    return Fn(() => {
      const slope = vec2(0).toVar();
      If(this.hasWaves, () => {
        slope.assign(this.output.sample(uv).level(float(0)).ba);
      });
      return slope;
    })();
  }

  sampleHeight(worldXZ: Node<"vec2">) {
    const { origin, size } = this.grid;
    const uv = worldXZ.sub(vec2(origin.x, origin.y)).div(vec2(size.x, size.y));
    return this.output.sample(uv).level(float(0)).r;
  }

  trackPlayer(
    delta: number,
    position: Vector3,
    radius: number,
    isInWater: boolean,
  ) {
    this.playerPosition.value.copy(position);
    this.playerRadius.value = radius;
    this.unsteppedSeconds += delta;
    const wavesFadeSeconds = rippleConfig.lifetime * LIFETIMES_UNTIL_CALM;
    this.activeSeconds = isInWater
      ? wavesFadeSeconds
      : Math.max(0, this.activeSeconds - delta);
  }

  compileAsync = () => graphics.renderer.compileComputeAsync(this.steps);

  render = () => {
    const isActive = this.activeSeconds > 0;
    if (!isActive) {
      this.unsteppedSeconds = 0;
      if (!this.hasWaves.value) return;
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

    const { strength, speed, lifetime } = rippleConfig;
    const cellsPerStep = (speed * STEP_SECONDS) / this.grid.cellSize;
    this.stiffness.value = cellsPerStep ** 2;
    this.damping.value = Math.exp(-STEP_SECONDS / lifetime);
    this.displacementPerStep.value = strength / stepCount;
    this.isClearing.value = false;
    this.hasWaves.value = true;
    for (let step = 0; step < stepCount; step++) this.runStep();
    this.previousPlayerPosition.value.copy(this.playerPosition.value);
  };

  private runStep() {
    graphics.renderer.compute(this.steps[this.readIndex]);
    this.readIndex = 1 - this.readIndex;
    this.output.value = this.heights[this.readIndex];
  }
}
