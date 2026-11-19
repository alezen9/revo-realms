import {
  type Box3,
  HalfFloatType,
  MathUtils,
  Vector2,
  type Vector3,
} from "three";
import {
  dot,
  exp,
  float,
  Fn,
  If,
  int,
  instanceIndex,
  instancedArray,
  ivec2,
  Return,
  smoothstep,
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
import { rippleConfig, uniforms } from "./waterConfig";

const STEP_SECONDS = 1 / 60;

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

export class WaterRipples {
  private grid;
  private heights;
  private steps;
  private output;
  private sourcePosition = uniform(new Vector2());
  private bowOffset = uniform(new Vector2());
  private sternOffset = uniform(new Vector2());
  private wakeForce = uniform(0);
  private bobForce = uniform(0);
  private impact = uniform(0);
  private inverseFalloff = uniform(0);
  private sourceRadiusSquared = uniform(0);
  private stiffness = uniform(0.015);
  private damping = uniform(0.99);
  private velocityDamping = uniform(1);
  private stepScale = uniform(1);
  private isClearing = uniform(false);
  private velocityXZ = new Vector2();
  private bobVelocity = 0;
  private pendingImpact = 0;
  private wasInWater = false;
  private elapsed = 0;
  private stepClock = 0;
  private activity = 0;
  private readIndex = 0;
  private hasWaves = uniform(false);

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
    const { cellSize, cells: wetCells, origin, width } = this.grid;
    const history = texture(read);
    const step = Fn(() => {
      const packed = cells.element(instanceIndex).toVar();
      const index = packed.shiftRight(4).toVar();
      const cell = ivec2(int(index.mod(width)), int(index.div(width))).toVar();
      If(this.isClearing, () => {
        textureStore(write, cell, vec4(0)).toWriteOnly();
        Return();
      });
      const center = history.load(cell).rg.toVar();
      // mirroring the center height across dry edges blocks flow through shore
      const left = packed
        .bitAnd(WEST)
        .notEqual(0)
        .select(history.load(cell.add(ivec2(-1, 0))).r, center.x);
      const right = packed
        .bitAnd(EAST)
        .notEqual(0)
        .select(history.load(cell.add(ivec2(1, 0))).r, center.x);
      const north = packed
        .bitAnd(NORTH)
        .notEqual(0)
        .select(history.load(cell.add(ivec2(0, -1))).r, center.x);
      const south = packed
        .bitAnd(SOUTH)
        .notEqual(0)
        .select(history.load(cell.add(ivec2(0, 1))).r, center.x);
      const laplacian = left
        .add(right)
        .add(north)
        .add(south)
        .sub(center.x.mul(4));
      const offset = vec2(cell)
        .add(0.5)
        .mul(cellSize)
        .add(vec2(origin.x, origin.y))
        .sub(this.sourcePosition);
      const distanceSquared = offset.dot(offset);
      const force = float(0).toVar();
      const impulse = float(0).toVar();
      If(distanceSquared.lessThan(this.sourceRadiusSquared), () => {
        const front = offset.sub(this.bowOffset);
        const rear = offset.sub(this.sternOffset);
        const crest = exp(dot(front, front).mul(this.inverseFalloff));
        const trough = exp(dot(rear, rear).mul(this.inverseFalloff));
        const bob = exp(distanceSquared.mul(this.inverseFalloff).div(1.4));
        const fade = smoothstep(
          this.sourceRadiusSquared.mul(0.8),
          this.sourceRadiusSquared,
          distanceSquared,
        ).oneMinus();
        force.assign(
          crest
            .sub(trough)
            .mul(this.wakeForce)
            .add(bob.mul(this.bobForce))
            .mul(fade),
        );
        impulse.assign(bob.mul(this.impact).mul(fade));
      });
      // at one nominal tick this matches the two-height wave recurrence
      const acceleration = laplacian
        .mul(this.stiffness)
        .add(force)
        .mul(this.damping)
        .add(center.x.mul(this.damping.sub(1)));
      const velocity = center.y
        .mul(this.velocityDamping)
        .add(acceleration.mul(this.stepScale))
        .add(impulse.mul(this.damping))
        .toVar();
      const height = center.x.add(velocity.mul(this.stepScale));
      const slope = vec2(left.sub(right), south.sub(north)).div(2 * cellSize);
      textureStore(write, cell, vec4(height, velocity, slope)).toWriteOnly();
    })().compute(wetCells.length);
    step.name = "Lake ripple simulation";
    return step;
  }

  sampleNormal(worldXZ: Node<"vec2">) {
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

  updateSource(
    delta: number,
    position: Vector3,
    radius: number,
    velocity: Vector3,
    isPlayerInWater: boolean,
    entrySpeed: number,
  ) {
    const { origin, size, cellSize, waterY } = this.grid;
    const x = position.x - origin.x;
    const z = position.z - origin.y;
    const immersion = MathUtils.clamp(1 + (waterY - position.y) / radius, 0, 2);
    const isInWater =
      isPlayerInWater && x >= 0 && z >= 0 && x < size.x && z < size.y;
    if (isInWater) {
      const response = 1 - Math.exp(-delta * 8);
      this.velocityXZ.x += (velocity.x - this.velocityXZ.x) * response;
      this.velocityXZ.y += (velocity.z - this.velocityXZ.y) * response;
      this.bobVelocity = MathUtils.damp(
        this.bobVelocity,
        velocity.y,
        1 / rippleConfig.bobResponseSeconds,
        delta,
      );
      const speed = this.velocityXZ.length();
      const motion = MathUtils.clamp(speed / 3, 0, 1);
      const contact = MathUtils.smoothstep(immersion, 0, 0.65);
      const waterline = Math.sqrt(immersion * (2 - immersion));
      const footprint = radius * Math.max(0.35, waterline);
      const frontDistance =
        footprint *
        (0.5 + 0.6 * MathUtils.clamp(uniforms.uRippleStretch.value / 3, 0, 1));
      const rearDistance = footprint * 0.65;
      const directionX = speed > 0.001 ? this.velocityXZ.x / speed : 0;
      const directionZ = speed > 0.001 ? this.velocityXZ.y / speed : 0;
      this.bowOffset.value.set(
        directionX * frontDistance,
        directionZ * frontDistance,
      );
      this.sternOffset.value.set(
        -directionX * rearDistance,
        -directionZ * rearDistance,
      );
      const falloff = Math.max(0.05, footprint * footprint * 1.5);
      const reach =
        Math.max(frontDistance, rearDistance) + 3.5 * Math.sqrt(falloff);
      this.sourcePosition.value.set(position.x, position.z);
      this.wakeForce.value =
        contact * motion * rippleConfig.movingStrength * 0.006;
      this.inverseFalloff.value = -1 / falloff;
      this.sourceRadiusSquared.value = reach * reach;
      this.bobForce.value =
        -MathUtils.clamp(this.bobVelocity, -1, 1) *
        contact *
        (1 - motion) *
        rippleConfig.idleStrength *
        0.002;
      if (!this.wasInWater || entrySpeed > 0) {
        this.pendingImpact = Math.max(
          this.pendingImpact,
          MathUtils.clamp(0.003 + entrySpeed * 0.006, 0, 0.04),
        );
      }
      this.activity = rippleConfig.lifetime * 3;
    } else {
      this.velocityXZ.set(0, 0);
      this.bobVelocity = 0;
      this.bobForce.value = 0;
      this.pendingImpact = 0;
      this.sourceRadiusSquared.value = 0;
      this.activity = Math.max(0, this.activity - delta);
    }
    this.wasInWater = isInWater;
    this.stiffness.value = Math.min(
      0.06 * (0.125 / cellSize) ** 2 * (rippleConfig.expansion / 4) ** 2,
      0.3,
    );
    this.damping.value = Math.exp(
      (-STEP_SECONDS * 1.2) / rippleConfig.lifetime,
    );
    this.elapsed += delta;
    this.stepClock += delta;
  }

  compileAsync = () => graphics.renderer.compileComputeAsync(this.steps);

  render = () => {
    if (this.activity <= 0) {
      this.elapsed = 0;
      this.stepClock = 0;
      if (!this.hasWaves.value) return;
      this.isClearing.value = true;
      this.hasWaves.value = false;
    } else {
      if (this.stepClock < STEP_SECONDS - 0.0001) return;
      // the 2d stencil's highest frequency sets the stable step at each stiffness
      const maxScale = Math.sqrt(
        3 / (8 * this.stiffness.value + 1 - this.damping.value),
      );
      const scale = Math.min(this.elapsed / STEP_SECONDS, maxScale, 4);
      this.stepScale.value = scale;
      this.velocityDamping.value = this.damping.value ** scale;
      this.impact.value = this.pendingImpact;
      this.pendingImpact = 0;
      this.elapsed = 0;
      this.stepClock =
        this.stepClock < STEP_SECONDS ? 0 : this.stepClock % STEP_SECONDS;
      this.isClearing.value = false;
      this.hasWaves.value = true;
    }
    graphics.renderer.compute(this.steps[this.readIndex]);
    this.readIndex = 1 - this.readIndex;
    this.output.value = this.heights[this.readIndex];
  };
}
