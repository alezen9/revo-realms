import {
  EPSILON,
  Fn,
  If,
  Loop,
  Return,
  atomicAdd,
  atomicLoad,
  atomicStore,
  float,
  hash,
  instanceIndex,
  instancedArray,
  inverseSqrt,
  max,
  min,
  mix,
  smoothstep,
  step,
  storage,
  texture,
  uint,
  vec3,
} from "three/tsl";
import {
  IndirectStorageBufferAttribute,
  type Node,
  type StorageBufferNode,
} from "three/webgpu";
import { assets, environment, stage } from "../../../../systems";
import { isVegetationSphereVisible } from "../../culling";
import { config, uniforms } from "../grassConfig";
import { packBlade, visibilityLayout } from "../grassData";
import {
  computeClumpRoot,
  computeGridOriginCell,
  placeClump,
} from "./placement";
import {
  computeBladeScale,
  computeClumpHeight,
  computeLeanLimit,
  computeRestLean,
  computeWindResponse,
  getBladeLocalOffset,
} from "./blade";
import { computeWindPush } from "./wind";
import {
  computeWindFieldUv,
  computeWindVelocity,
} from "../../../../shaders/wind";
import { selectClumpLod } from "./lod";

const {
  LOD_DRAW_PROFILES,
  LOD_COUNT,
  INDIRECT_ARGS_STRIDE,
  INDEX_COUNT_INDEX,
  INSTANCE_COUNT_INDEX,
  FIRST_INSTANCE_INDEX,
  BLADE_HEIGHT,
  BLADES_PER_CLUMP,
  CLUMP_COUNT,
  BLADE_COUNT,
  TILE_SIZE,
  CLUMP_SPACING,
  CLUMP_LOCAL_RADIUS,
  WORKGROUP_SIZE,
  MIN_VISIBLE_SCALE,
  EDGE_GROWTH,
  STOCHASTIC_HYSTERESIS,
  BLADE_HEIGHT_VARIATION,
  MAX_REACH_PER_BLADE_LENGTH,
} = config;

export class GrassCompute {
  readonly indirectDrawAttribute = new IndirectStorageBufferAttribute(
    createIndirectDrawArguments(),
    1,
  );
  // x -> root world x
  // y -> root world z
  // z -> terrain height
  // w -> dryness
  readonly data1 = instancedArray(CLUMP_COUNT, "vec4");
  // x -> mask growth
  // y -> lushness
  private readonly data2 = instancedArray(CLUMP_COUNT, "vec2");
  // packed visible blade mask, lod, draw offset and active bit
  private readonly data3 = instancedArray(CLUMP_COUNT, "uint");
  // crush from 0 (standing) to 1 (fully crushed)
  private readonly data4 = instancedArray(CLUMP_COUNT, "float");
  // x -> packed lean x and z
  // y -> packed scale and wind lighting projection
  readonly data5 = instancedArray(BLADE_COUNT, "uvec2");
  // visible blade index
  readonly data6 = instancedArray(BLADE_COUNT, "uint");
  // indexed indirect draw arguments for each lod
  private readonly data7 = storage(
    this.indirectDrawAttribute,
    "uint",
    this.indirectDrawAttribute.count,
  ).toAtomic();
  readonly computeInit;
  readonly computeUpdate;
  readonly computeCompact;
  readonly computeResetInstanceCount;
  private readonly terrainMasks;
  private readonly noiseAtlas;

  constructor() {
    if (BLADE_COUNT > visibilityLayout.offsetMask + 1) {
      throw new Error("[Grass] blade capacity exceeds the packed draw offset");
    }

    this.indirectDrawAttribute.name = "grass.indirectDrawArguments";
    this.data1.value.name = "grass.clumpRoots";
    this.data2.value.name = "grass.clumpGrowth";
    this.data3.value.name = "grass.clumpVisibility";
    this.data4.value.name = "grass.clumpCrush";
    this.data5.value.name = "grass.blades";
    this.data6.value.name = "grass.visibleIndices";

    this.terrainMasks = texture(assets.resources.terrainMasks);
    this.noiseAtlas = texture(assets.resources.noiseAtlas);
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = Fn(this.initClumps)().compute(CLUMP_COUNT, workgroup);
    this.computeUpdate = Fn(this.updateClumps)().compute(
      CLUMP_COUNT,
      workgroup,
    );
    this.computeCompact = Fn(this.compactVisibleBlades)().compute(
      CLUMP_COUNT,
      workgroup,
    );
    this.computeResetInstanceCount = Fn(this.resetInstanceCounts)().compute(
      1,
      [1],
    );
  }

  private initClumps = () => {
    const rootXZ = computeClumpRoot(uniforms.uPlayerPosition.xz).toVar();
    placeClump(
      this.data1,
      this.data2,
      rootXZ,
      this.terrainMasks,
      this.noiseAtlas,
    );
  };

  private updateClumps = () => {
    const clumpRoot = this.data1.element(instanceIndex);
    const growth = this.data2.element(instanceIndex);
    const visibility = this.data3.element(instanceIndex);
    visibility.assign(visibility.bitAnd(uint(visibilityLayout.inactiveMask)));
    const crush = this.data4.element(instanceIndex);

    const gridStart = computeGridOriginCell(uniforms.uPlayerPosition.xz).mul(
      CLUMP_SPACING,
    );
    const gridOffset = clumpRoot.xy.sub(gridStart);
    const isPastGridStart = step(0, min(gridOffset.x, gridOffset.y));
    const isBeforeGridEnd = step(max(gridOffset.x, gridOffset.y), TILE_SIZE);

    If(isPastGridStart.mul(isBeforeGridEnd).equal(0), () => {
      placeClump(
        this.data1,
        this.data2,
        computeClumpRoot(uniforms.uPlayerPosition.xz),
        this.terrainMasks,
        this.noiseAtlas,
      );
      visibility.assign(uint(0));
      crush.assign(0);
    });

    const rootXZ = clumpRoot.xy.toVar();
    const trailContact = computeTrailContact(rootXZ);
    const trailRecovery = uniforms.uTrailDelta.div(
      uniforms.uTrailRecoverySeconds,
    );
    const recoveredCrush = crush.sub(trailRecovery).max(0);
    const nextCrush = max(recoveredCrush, trailContact).toVar();

    If(max(crush, nextCrush).greaterThan(0), () => {
      crush.assign(nextCrush);
    });

    const clumpPosition = vec3(rootXZ.x, clumpRoot.z, rootXZ.y).toVar();
    const clumpHeight = computeClumpHeight(growth.x, growth.y).toVar();
    const maxBladeScale = clumpHeight.mul(1 + BLADE_HEIGHT_VARIATION);
    const maxBladeReach = maxBladeScale
      .mul(BLADE_HEIGHT)
      .mul(MAX_REACH_PER_BLADE_LENGTH);
    const maxBladeWidth = uniforms.uBladeWidth.mul(uniforms.uWidthFarGain);
    const boundsRadius = maxBladeReach
      .add(maxBladeWidth)
      .add(CLUMP_LOCAL_RADIUS);
    const isInFrustum = isVegetationSphereVisible(clumpPosition, boundsRadius);
    const hasGrass = step(MIN_VISIBLE_SCALE, maxBladeScale);

    If(isInFrustum.mul(hasGrass).equal(0), () => {
      Return();
    });

    const playerOffset = rootXZ.sub(uniforms.uPlayerPosition.xz);
    const edgeDensity = smoothstep(
      EDGE_GROWTH.sparse,
      EDGE_GROWTH.full,
      growth.x,
    );
    const playerDistanceSquared = playerOffset.dot(playerOffset);
    const densityKeep = computeDensityKeep(playerDistanceSquared)
      .mul(edgeDensity)
      .toVar();
    const cameraOffset = clumpPosition.sub(stage.uPlayerCameraPosition).toVar();
    const inverseCameraDistance = inverseSqrt(
      max(cameraOffset.dot(cameraOffset), EPSILON),
    );
    const projectedHeightBase = stage.uFy
      .mul(BLADE_HEIGHT)
      .mul(inverseCameraDistance)
      .toVar();

    const previousVisibleBits = visibility.toVar();
    const visibleBits = uint(0).toVar();
    const visibleBladeCount = uint(0).toVar();
    const tallestVisibleScale = float(0).toVar();
    const windFieldUv = computeWindFieldUv(
      rootXZ,
      environment.uWindTravel,
      environment.uWindFieldSize,
    );
    const windSample = this.noiseAtlas.sample(windFieldUv);
    const windVelocity = computeWindVelocity(
      windSample,
      environment.uWindVelocity,
      environment.uWindVariation,
    ).toVar();

    Loop(
      { start: 0, end: BLADES_PER_CLUMP, type: "uint" },
      ({ i: bladeSlot }) => {
        const bladeIndex = getBladeIndex(bladeSlot).toVar();
        const fullScale = computeBladeScale(clumpHeight, bladeIndex).toVar();
        const wasVisible = float(
          previousVisibleBits.shiftRight(bladeSlot).bitAnd(uint(1)),
        );
        const isKept = computeThinningVisibility(
          projectedHeightBase,
          densityKeep,
          fullScale,
          wasVisible,
          bladeIndex,
        );
        const isTallEnough = step(MIN_VISIBLE_SCALE, fullScale);
        const isVisible = uint(isKept.mul(isTallEnough)).toVar();

        visibleBits.assign(visibleBits.bitOr(isVisible.shiftLeft(bladeSlot)));
        visibleBladeCount.addAssign(isVisible);

        If(isVisible.equal(uint(1)), () => {
          tallestVisibleScale.assign(max(tallestVisibleScale, fullScale));
          const crushedScale = fullScale.mul(uniforms.uTrailRemainingHeight);
          const bladeScale = mix(fullScale, crushedScale, nextCrush).toVar();
          const bladeSeed = hash(bladeIndex).toVar();
          const bladeLocalOffset = getBladeLocalOffset(
            bladeSlot,
            instanceIndex,
          ).toVar();
          const bladeXZ = rootXZ.add(bladeLocalOffset).toVar();

          const restLean = computeRestLean(
            bladeLocalOffset.div(CLUMP_LOCAL_RADIUS),
            bladeScale,
            bladeSeed,
          );
          const windResponse = computeWindResponse(bladeScale);
          const windPush = computeWindPush(
            windVelocity,
            windResponse,
            bladeSeed,
          ).toVar();
          const pushXZ = restLean.add(windPush).toVar();
          const leanLimit = computeLeanLimit(pushXZ, bladeScale).toVar();

          const viewDirectionXZ = uniforms.uRenderCameraPosition.xz
            .sub(bladeXZ)
            .normalize();
          const windProjection = windPush.dot(viewDirectionXZ).mul(leanLimit);

          this.data5
            .element(bladeIndex)
            .assign(
              packBlade(pushXZ.mul(leanLimit), bladeScale, windProjection),
            );
        });
      },
    );

    If(visibleBladeCount.equal(0), () => {
      visibility.assign(uint(0));
      Return();
    });

    const viewDepth = max(
      cameraOffset.dot(uniforms.uLodViewDirection),
      uniforms.uLodNearPlane,
    );
    const projectedPixels = tallestVisibleScale
      .mul(BLADE_HEIGHT)
      .mul(uniforms.uLodPixelScale)
      .div(viewDepth);
    const lodIndex = selectClumpLod(
      projectedPixels,
      cameraOffset.xz,
      previousVisibleBits,
    ).toVar();
    const drawSlotStart = reserveDrawSlots(
      this.data7,
      lodIndex,
      visibleBladeCount,
    ).toVar();
    visibility.assign(
      visibleBits
        .bitOr(lodIndex.shiftLeft(uint(visibilityLayout.lodShift)))
        .bitOr(drawSlotStart.shiftLeft(uint(visibilityLayout.offsetShift)))
        .bitOr(uint(visibilityLayout.activeBit)),
    );
  };

  private compactVisibleBlades = () => {
    const highCount = atomicLoad(this.data7.element(INSTANCE_COUNT_INDEX));
    const midCount = atomicLoad(
      this.data7.element(INDIRECT_ARGS_STRIDE + INSTANCE_COUNT_INDEX),
    );
    If(instanceIndex.equal(uint(0)), () => {
      atomicStore(this.data7.element(FIRST_INSTANCE_INDEX), uint(0));
      atomicStore(
        this.data7.element(INDIRECT_ARGS_STRIDE + FIRST_INSTANCE_INDEX),
        highCount,
      );
      atomicStore(
        this.data7.element(2 * INDIRECT_ARGS_STRIDE + FIRST_INSTANCE_INDEX),
        highCount.add(midCount),
      );
    });
    const state = this.data3.element(instanceIndex);
    If(state.bitAnd(uint(visibilityLayout.activeBit)).equal(uint(0)), () => {
      Return();
    });
    const lod = state
      .shiftRight(uint(visibilityLayout.lodShift))
      .bitAnd(uint(visibilityLayout.lodMask));
    const offset = state
      .shiftRight(uint(visibilityLayout.offsetShift))
      .bitAnd(uint(visibilityLayout.offsetMask));
    const base = uint(0).toVar();
    If(lod.greaterThan(uint(0)), () => {
      base.assign(highCount);
    });
    If(lod.greaterThan(uint(1)), () => {
      base.addAssign(midCount);
    });
    const written = uint(0).toVar();
    Loop(
      { start: 0, end: BLADES_PER_CLUMP, type: "uint" },
      ({ i: bladeSlot }) => {
        If(state.shiftRight(bladeSlot).bitAnd(uint(1)).equal(uint(1)), () => {
          this.data6
            .element(base.add(offset).add(written))
            .assign(getBladeIndex(bladeSlot));
          written.addAssign(1);
        });
      },
    );
  };

  private resetInstanceCounts = () => {
    Loop({ start: 0, end: LOD_COUNT, type: "uint" }, ({ i: lodIndex }) => {
      const instanceCountIndex = lodIndex
        .mul(INDIRECT_ARGS_STRIDE)
        .add(INSTANCE_COUNT_INDEX);
      atomicStore(this.data7.element(instanceCountIndex), 0);
    });
  };
}

const getBladeIndex = Fn<[bladeSlot: Node<"uint">], Node<"uint">>(
  ([bladeSlot]) => bladeSlot.mul(CLUMP_COUNT).add(instanceIndex),
);

const computeDensityKeep = Fn<
  [playerDistanceSquared: Node<"float">],
  Node<"float">
>(([playerDistanceSquared]) => {
  const { uFullDensityRadius, uDensityFalloffRadius, uFarDensity } = uniforms;
  const fullDensityRadiusSquared = uFullDensityRadius.mul(uFullDensityRadius);
  const falloffRadiusSquared = uDensityFalloffRadius.mul(uDensityFalloffRadius);
  const falloffRangeSquared = max(
    falloffRadiusSquared.sub(fullDensityRadiusSquared),
    EPSILON,
  );
  const falloffFactor = playerDistanceSquared
    .sub(fullDensityRadiusSquared)
    .div(falloffRangeSquared)
    .clamp();
  return mix(1, uFarDensity, falloffFactor);
});

const computeThinningVisibility = Fn<
  [
    projectedHeightBase: Node<"float">,
    densityKeep: Node<"float">,
    bladeScale: Node<"float">,
    wasVisible: Node<"float">,
    bladeIndex: Node<"uint">,
  ],
  Node<"float">
>(([projectedHeightBase, densityKeep, bladeScale, wasVisible, bladeIndex]) => {
  const projectedBladeHeight = projectedHeightBase.mul(bladeScale);
  const screenKeep = smoothstep(
    uniforms.uProjectedHeightMin,
    uniforms.uProjectedHeightFull,
    projectedBladeHeight,
  );
  const keepProbability = densityKeep.mul(screenKeep);
  const keepRoll = hash(bladeIndex.add(9176));
  const enterThreshold = keepRoll.add(STOCHASTIC_HYSTERESIS);
  const stayThreshold = max(keepRoll.sub(STOCHASTIC_HYSTERESIS), EPSILON);
  const canEnter = step(enterThreshold, keepProbability);
  const canStay = step(stayThreshold, keepProbability);
  return mix(canEnter, canStay, wasVisible);
});

const computeTrailContact = Fn<[clumpXZ: Node<"vec2">], Node<"float">>(
  ([clumpXZ]) => {
    const { uTrailStart, uTrailRadius, uPlayerPosition } = uniforms;
    const sweep = uPlayerPosition.xz.sub(uTrailStart);
    const clumpFromStart = clumpXZ.sub(uTrailStart);
    const sweepLengthSquared = max(sweep.dot(sweep), EPSILON);
    const sweepProgress = clumpFromStart.dot(sweep).div(sweepLengthSquared);
    const closestSweepPoint = uTrailStart.add(sweep.mul(sweepProgress.clamp()));
    const sweepOffset = clumpXZ.sub(closestSweepPoint);

    const trailFalloff = smoothstep(
      0,
      uTrailRadius.mul(uTrailRadius),
      sweepOffset.dot(sweepOffset),
    );
    return float(1).sub(trailFalloff).mul(float(uniforms.uIsGrounded));
  },
);

const reserveDrawSlots = Fn<
  [
    drawArguments: StorageBufferNode<"uint">,
    lodIndex: Node<"uint">,
    visibleBladeCount: Node<"uint">,
  ],
  Node<"uint">
>(([drawArguments, lodIndex, visibleBladeCount]) => {
  const instanceCountIndex = lodIndex
    .mul(INDIRECT_ARGS_STRIDE)
    .add(INSTANCE_COUNT_INDEX);
  const drawStartIndex = atomicAdd(
    drawArguments.element(instanceCountIndex),
    visibleBladeCount,
  );
  return drawStartIndex;
});

const createIndirectDrawArguments = () => {
  const drawArguments = new Uint32Array(LOD_COUNT * INDIRECT_ARGS_STRIDE);

  for (let lod = 0; lod < LOD_COUNT; lod++) {
    const drawArgsBase = lod * INDIRECT_ARGS_STRIDE;
    const indexCountIndex = drawArgsBase + INDEX_COUNT_INDEX;
    const firstInstanceIndex = drawArgsBase + FIRST_INSTANCE_INDEX;
    drawArguments[indexCountIndex] = LOD_DRAW_PROFILES[lod].indexCount;
    drawArguments[firstInstanceIndex] = lod * BLADE_COUNT;
  }

  return drawArguments;
};
