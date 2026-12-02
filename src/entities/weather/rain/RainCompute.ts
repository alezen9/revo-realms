import {
  abs,
  atomicAdd,
  atomicStore,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  mix,
  mod,
  Return,
  storage,
  uint,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { IndirectStorageBufferAttribute, type Node } from "three/webgpu";
import { graphics, stage } from "../../../systems";
import { gameTime } from "../../../systems/time/gameTime";
import { config, uniforms } from "./rainConfig";
import { computeDropFallSpeed } from "./rainDrop";

const {
  DROPS_PER_SIDE,
  POOL_SIZE,
  WORKGROUP_SIZE,
  INDIRECT_ARGS_STRIDE,
  STREAK_DRAW,
  SPLASH_DRAW,
  SPLASH_SHARE,
  SPLASH_SECONDS,
  NEAR_FADE_START_IN_METERS,
  BEND_HEIGHT_IN_METERS,
} = config;
const INSTANCE_COUNT_FIELD = 1;
const STREAK_COUNT_INDEX =
  STREAK_DRAW * INDIRECT_ARGS_STRIDE + INSTANCE_COUNT_FIELD;
const SPLASH_COUNT_INDEX =
  SPLASH_DRAW * INDIRECT_ARGS_STRIDE + INSTANCE_COUNT_FIELD;
const ROLLS_PER_LANDING = 6;
const ONE = uint(1);
const NORMAL_STEP_IN_METERS = 0.15;
const X_STEP = vec2(NORMAL_STEP_IN_METERS, 0);
const Z_STEP = vec2(0, NORMAL_STEP_IN_METERS);

const dropCellSize = uniforms.uRainDistance.mul(2).div(DROPS_PER_SIDE);

export class RainCompute {
  readonly indirectDrawAttribute = new IndirectStorageBufferAttribute(
    new Uint32Array(INDIRECT_ARGS_STRIDE * 2),
    1,
  );
  // x -> x
  // y -> height
  // z -> z
  // w -> bend progress, 1 above the bend height and 0 at landing
  readonly data1 = instancedArray(POOL_SIZE, "vec4");
  // drop index of each streak
  readonly data2 = instancedArray(POOL_SIZE, "uint");
  // x -> landing x
  // y -> landing height
  // z -> landing z
  // w -> splash progress from 0 to 1
  readonly data3 = instancedArray(POOL_SIZE, "vec4");
  // x -> surface normal x
  // y -> surface normal z
  // z -> size roll
  // w -> shape roll
  readonly data4 = instancedArray(POOL_SIZE, "vec4");
  // indexed indirect draw arguments, streaks then splashes
  private readonly data5 = storage(
    this.indirectDrawAttribute,
    "uint",
    this.indirectDrawAttribute.count,
  ).toAtomic();
  readonly computeReset;
  readonly computeUpdate;

  constructor() {
    this.indirectDrawAttribute.name = "rain.indirectDrawArguments";
    this.data1.value.name = "rain.streaks";
    this.data2.value.name = "rain.streakDropIndices";
    this.data3.value.name = "rain.splashes";
    this.data4.value.name = "rain.splashLooks";
    this.computeReset = Fn(this.resetCounts)().compute(1, [1]);
    this.computeUpdate = Fn(this.updateDrops)().compute(POOL_SIZE, [
      WORKGROUP_SIZE,
    ]);
  }

  private resetCounts = () => {
    const streakCount = this.data5.element(STREAK_COUNT_INDEX);
    const splashCount = this.data5.element(SPLASH_COUNT_INDEX);
    const emptyCount = uint(0);
    atomicStore(streakCount, emptyCount);
    atomicStore(splashCount, emptyCount);
  };

  private updateDrops = () => {
    const { uActiveShare, uColumnTop, uColumnBottom, uBend } = uniforms;
    const dropIndex = instanceIndex;
    const activityRoll = hash(dropIndex);
    const isInactive = activityRoll.greaterThanEqual(uActiveShare);
    If(isInactive, () => {
      Return();
    });

    const fallSpeed = computeDropFallSpeed(dropIndex);
    const columnHeight = uColumnTop.sub(uColumnBottom);
    const phaseSeed = dropIndex.add(POOL_SIZE * 2);
    const phaseRoll = hash(phaseSeed);
    const phaseDistance = phaseRoll.mul(columnHeight);
    const travelled = gameTime.mul(fallSpeed).add(phaseDistance);
    const cycleProgress = travelled.div(columnHeight);
    const cycle = floor(cycleProgress);
    const fallDistance = mod(travelled, columnHeight);
    const fallTime = fallDistance.div(fallSpeed);
    const height = uColumnTop.sub(fallDistance);

    const landing = cycle.toUint().mul(POOL_SIZE).add(dropIndex);
    const landingSeed = landing.mul(ROLLS_PER_LANDING);
    const landingXZ = computeLandingXZ(dropIndex, landingSeed);
    const surface = graphics.surfaceHeight.sampleSurface(landingXZ);
    const isOutOfView = surface.isInside.not();
    If(isOutOfView, () => {
      Return();
    });

    const fallToSurface = uColumnTop.sub(surface.height);
    const landingTime = fallToSurface.div(fallSpeed);
    const isFalling = fallTime.lessThan(landingTime);
    If(isFalling, () => {
      const heightAboveLanding = height.sub(surface.height);
      const bendProgress = heightAboveLanding
        .div(BEND_HEIGHT_IN_METERS)
        .clamp();
      const groundShare = float(1).sub(bendProgress);
      const groundShareSquared = groundShare.mul(groundShare);
      const bendShape = float(1).sub(groundShareSquared);
      const driftToLanding = uBend.mul(bendShape);
      const dropXZ = landingXZ.sub(driftToLanding);
      const position = vec3(dropXZ.x, height, dropXZ.y);
      const cameraDistance = position.distance(stage.uPlayerCameraPosition);
      const isTooClose = cameraDistance.lessThan(NEAR_FADE_START_IN_METERS);
      If(isTooClose, () => {
        Return();
      });

      const streakCount = this.data5.element(STREAK_COUNT_INDEX);
      const streakSlot = atomicAdd(streakCount, ONE);
      const streak = vec4(position, bendProgress);
      this.data1.element(streakSlot).assign(streak);
      this.data2.element(streakSlot).assign(dropIndex);
      Return();
    });

    const shareSeed = landingSeed.add(2);
    const secondsSeed = landingSeed.add(3);
    const shareRoll = hash(shareSeed);
    const secondsRoll = hash(secondsSeed);
    const splashSeconds = mix(
      SPLASH_SECONDS.min,
      SPLASH_SECONDS.max,
      secondsRoll,
    );
    const splashAge = fallTime.sub(landingTime);
    const canSplash = surface.splash.greaterThan(0.5);
    const isPicked = shareRoll.lessThan(SPLASH_SHARE);
    const isFresh = splashAge.lessThan(splashSeconds);
    const isSplashing = canSplash.and(isPicked).and(isFresh);
    If(isSplashing.not(), () => {
      Return();
    });

    const sizeSeed = landingSeed.add(4);
    const shapeSeed = landingSeed.add(5);
    const sizeRoll = hash(sizeSeed);
    const shapeRoll = hash(shapeSeed);
    const progress = splashAge.div(splashSeconds);
    const normal = computeSurfaceNormal(landingXZ, surface.height);
    const splashCount = this.data5.element(SPLASH_COUNT_INDEX);
    const splashSlot = atomicAdd(splashCount, ONE);
    const splash = vec4(landingXZ.x, surface.height, landingXZ.y, progress);
    const splashLook = vec4(normal.x, normal.z, sizeRoll, shapeRoll);
    this.data3.element(splashSlot).assign(splash);
    this.data4.element(splashSlot).assign(splashLook);
  };
}

const computeLandingXZ = Fn<
  [dropIndex: Node<"uint">, landingSeed: Node<"uint">],
  Node<"vec2">
>(([dropIndex, landingSeed]) => {
  const index = float(dropIndex);
  const rowPosition = index.div(DROPS_PER_SIDE);
  const row = floor(rowPosition);
  const rowStart = row.mul(DROPS_PER_SIDE);
  const column = index.sub(rowStart);
  const slot = vec2(column, row);
  const playerCellPosition = uniforms.uPlayerPosition.xz.div(dropCellSize);
  const playerCell = floor(playerCellPosition);
  const gridOrigin = playerCell.sub(DROPS_PER_SIDE / 2);
  const slotFromOrigin = slot.sub(gridOrigin);
  const cellFromOrigin = mod(slotFromOrigin, DROPS_PER_SIDE);
  const cell = gridOrigin.add(cellFromOrigin);

  const jitterZSeed = landingSeed.add(1);
  const jitterX = hash(landingSeed);
  const jitterZ = hash(jitterZSeed);
  const jitter = vec2(jitterX, jitterZ);
  return cell.add(jitter).mul(dropCellSize);
});

const computeSurfaceNormal = Fn<
  [surfaceXZ: Node<"vec2">, surfaceHeight: Node<"float">],
  Node<"vec3">
>(([surfaceXZ, surfaceHeight]) => {
  const xSlope = computeGentlerSlope(surfaceXZ, surfaceHeight, X_STEP);
  const zSlope = computeGentlerSlope(surfaceXZ, surfaceHeight, Z_STEP);
  const xTilt = xSlope.negate();
  const zTilt = zSlope.negate();
  const normal = vec3(xTilt, 1, zTilt);
  return normal.normalize();
});

// the gentler side keeps a splash on a ledge from tilting toward the drop below
const computeGentlerSlope = Fn<
  [surfaceXZ: Node<"vec2">, surfaceHeight: Node<"float">, step: Node<"vec2">],
  Node<"float">
>(([surfaceXZ, surfaceHeight, step]) => {
  const behindXZ = surfaceXZ.sub(step);
  const aheadXZ = surfaceXZ.add(step);
  const behind = graphics.surfaceHeight.sampleSurface(behindXZ);
  const ahead = graphics.surfaceHeight.sampleSurface(aheadXZ);
  const behindRise = surfaceHeight.sub(behind.height);
  const aheadRise = ahead.height.sub(surfaceHeight);
  const behindSize = abs(behindRise);
  const aheadSize = abs(aheadRise);
  const isBehindGentler = behindSize.lessThan(aheadSize);
  const rise = isBehindGentler.select(behindRise, aheadRise);
  return rise.div(NORMAL_STEP_IN_METERS);
});
