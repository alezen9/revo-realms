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
  type TextureNode,
} from "three/webgpu";
import { assets, stage } from "../../../systems";
import { computeSphereFrustumVisibility } from "../../../shaders/frustum";
import { config, uniforms } from "../grassConfig";
import {
  createBladeBuffer,
  createClumpCrushBuffer,
  createClumpGrowthBuffer,
  createClumpRootBuffer,
  createClumpVisibilityBuffer,
  createVisibleIndexBuffer,
  packBlade,
  type BladeBuffer,
  type ClumpCrushBuffer,
  type ClumpGrowthBuffer,
  type ClumpRootBuffer,
  type ClumpVisibilityBuffer,
  type VisibleIndexBuffer,
} from "../grassData";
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
import { computeGust, computeWindPush } from "./wind";

const {
  LOD_DRAW_PROFILES,
  LOD_COUNT,
  LOD_HYSTERESIS,
  LOD_DISTANCE_TRANSITION_METERS,
  LOD_THRESHOLD_VARIATION,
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
  STOCHASTIC_HYSTERESIS,
  BLADE_HEIGHT_VARIATION,
  MAX_REACH_PER_BLADE_LENGTH,
} = config;

type DrawArguments = ReturnType<typeof createDrawArgumentsNode>;

const createDrawArgumentsNode = (attribute: IndirectStorageBufferAttribute) =>
  storage(attribute, "uint", attribute.count).toAtomic();

export class GrassCompute {
  readonly indirectDrawAttribute = new IndirectStorageBufferAttribute(
    createIndirectDrawArguments(),
    1,
  );
  readonly clumpRoots = createClumpRootBuffer();
  readonly blades = createBladeBuffer();
  readonly visibleIndices = createVisibleIndexBuffer();
  readonly computeInit;
  readonly computeUpdate;
  readonly computeCompact;
  readonly computeResetInstanceCount;
  private clumpGrowth = createClumpGrowthBuffer();
  private clumpVisibility = createClumpVisibilityBuffer();
  private clumpCrush = createClumpCrushBuffer();

  constructor() {
    if (BLADE_COUNT > 0x200000) {
      throw new Error("[Grass] blade capacity exceeds the packed draw offset");
    }

    this.indirectDrawAttribute.name = "grass.indirectDrawArguments";
    this.clumpRoots.value.name = "grass.clumpRoots";
    this.clumpGrowth.value.name = "grass.clumpGrowth";
    this.clumpVisibility.value.name = "grass.clumpVisibility";
    this.clumpCrush.value.name = "grass.clumpCrush";
    this.blades.value.name = "grass.blades";
    this.visibleIndices.value.name = "grass.visibleIndices";

    const drawArguments = createDrawArgumentsNode(this.indirectDrawAttribute);
    const terrainMasks = texture(assets.resources.terrainMasks);
    const heightmap = texture(assets.resources.heightmap);
    const noiseAtlas = texture(assets.resources.noiseAtlas);
    const workgroup = [WORKGROUP_SIZE];

    this.computeInit = initClumps(
      this.clumpRoots,
      this.clumpGrowth,
      terrainMasks,
      heightmap,
      noiseAtlas,
    ).compute(CLUMP_COUNT, workgroup);
    this.computeUpdate = updateClumps(
      this.clumpRoots,
      this.clumpGrowth,
      this.clumpVisibility,
      this.clumpCrush,
      this.blades,
      drawArguments,
      terrainMasks,
      heightmap,
      noiseAtlas,
    ).compute(CLUMP_COUNT, workgroup);
    this.computeCompact = compactVisibleBlades(
      this.clumpVisibility,
      this.visibleIndices,
      drawArguments,
    ).compute(CLUMP_COUNT, workgroup);
    this.computeResetInstanceCount = resetInstanceCounts(drawArguments).compute(
      1,
      [1],
    );
  }
}

const initClumps = Fn<
  [
    clumpRoots: ClumpRootBuffer,
    clumpGrowth: ClumpGrowthBuffer,
    terrainMasks: TextureNode,
    heightmap: TextureNode,
    noiseAtlas: TextureNode,
  ],
  void
>(([clumpRoots, clumpGrowth, terrainMasks, heightmap, noiseAtlas]) => {
  const rootXZ = computeClumpRoot(uniforms.uPlayerPosition.xz).toVar();
  placeClump(
    clumpRoots,
    clumpGrowth,
    rootXZ,
    terrainMasks,
    heightmap,
    noiseAtlas,
  );
});

const updateClumps = Fn<
  [
    clumpRoots: ClumpRootBuffer,
    clumpGrowth: ClumpGrowthBuffer,
    clumpVisibility: ClumpVisibilityBuffer,
    clumpCrush: ClumpCrushBuffer,
    blades: BladeBuffer,
    drawArguments: DrawArguments,
    terrainMasks: TextureNode,
    heightmap: TextureNode,
    noiseAtlas: TextureNode,
  ],
  void
>(
  ([
    clumpRoots,
    clumpGrowth,
    clumpVisibility,
    clumpCrush,
    blades,
    drawArguments,
    terrainMasks,
    heightmap,
    noiseAtlas,
  ]) => {
    const clumpRoot = clumpRoots.element(instanceIndex);
    const growth = clumpGrowth.element(instanceIndex);
    const visibility = clumpVisibility.element(instanceIndex);
    visibility.assign(visibility.bitAnd(uint(0x7fffffff)));
    const crush = clumpCrush.element(instanceIndex);

    const gridStart = computeGridOriginCell(uniforms.uPlayerPosition.xz).mul(
      CLUMP_SPACING,
    );
    const gridOffset = clumpRoot.xy.sub(gridStart);
    const isPastGridStart = step(0, min(gridOffset.x, gridOffset.y));
    const isBeforeGridEnd = step(max(gridOffset.x, gridOffset.y), TILE_SIZE);

    If(isPastGridStart.mul(isBeforeGridEnd).equal(0), () => {
      placeClump(
        clumpRoots,
        clumpGrowth,
        computeClumpRoot(uniforms.uPlayerPosition.xz),
        terrainMasks,
        heightmap,
        noiseAtlas,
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
    const isInFrustum = computeSphereFrustumVisibility(
      clumpPosition,
      boundsRadius,
      stage.uFrustumPlanes,
    );
    const hasGrass = step(MIN_VISIBLE_SCALE, maxBladeScale);

    If(isInFrustum.mul(hasGrass).equal(0), () => {
      Return();
    });

    const playerOffset = rootXZ.sub(uniforms.uPlayerPosition.xz);
    const densityKeep = computeDensityKeep(
      playerOffset.dot(playerOffset),
    ).toVar();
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
    const gust = computeGust(rootXZ).toVar();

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
          const windPush = computeWindPush(
            bladeXZ,
            gust,
            computeWindResponse(bladeScale),
            bladeSeed,
          ).toVar();
          const pushXZ = restLean.add(windPush).toVar();
          const leanLimit = computeLeanLimit(pushXZ, bladeScale).toVar();

          const viewDirectionXZ = uniforms.uRenderCameraPosition.xz
            .sub(bladeXZ)
            .normalize();
          const windProjection = windPush.dot(viewDirectionXZ).mul(leanLimit);

          blades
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
      drawArguments,
      lodIndex,
      visibleBladeCount,
    ).toVar();
    visibility.assign(
      visibleBits
        .bitOr(lodIndex.shiftLeft(uint(8)))
        .bitOr(drawSlotStart.shiftLeft(uint(10)))
        .bitOr(uint(0x80000000)),
    );
  },
);

const compactVisibleBlades = Fn<
  [
    clumpVisibility: ClumpVisibilityBuffer,
    visibleIndices: VisibleIndexBuffer,
    drawArguments: DrawArguments,
  ],
  void
>(([clumpVisibility, visibleIndices, drawArguments]) => {
  const highCount = atomicLoad(drawArguments.element(INSTANCE_COUNT_INDEX));
  const midCount = atomicLoad(
    drawArguments.element(INDIRECT_ARGS_STRIDE + INSTANCE_COUNT_INDEX),
  );
  If(instanceIndex.equal(uint(0)), () => {
    atomicStore(drawArguments.element(FIRST_INSTANCE_INDEX), uint(0));
    atomicStore(
      drawArguments.element(INDIRECT_ARGS_STRIDE + FIRST_INSTANCE_INDEX),
      highCount,
    );
    atomicStore(
      drawArguments.element(2 * INDIRECT_ARGS_STRIDE + FIRST_INSTANCE_INDEX),
      highCount.add(midCount),
    );
  });
  const state = clumpVisibility.element(instanceIndex);
  If(state.bitAnd(uint(0x80000000)).equal(uint(0)), () => {
    Return();
  });
  const lod = state.shiftRight(uint(8)).bitAnd(uint(3));
  const offset = state.shiftRight(uint(10)).bitAnd(uint(0x1fffff));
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
        visibleIndices
          .element(base.add(offset).add(written))
          .assign(getBladeIndex(bladeSlot));
        written.addAssign(1);
      });
    },
  );
});

const resetInstanceCounts = Fn<[drawArguments: DrawArguments], void>(
  ([drawArguments]) => {
    Loop({ start: 0, end: LOD_COUNT, type: "uint" }, ({ i: lodIndex }) => {
      const instanceCountIndex = lodIndex
        .mul(INDIRECT_ARGS_STRIDE)
        .add(INSTANCE_COUNT_INDEX);
      atomicStore(drawArguments.element(instanceCountIndex), 0);
    });
  },
);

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

const selectClumpLod = Fn<
  [
    projectedPixels: Node<"float">,
    cameraOffsetXZ: Node<"vec2">,
    previousState: Node<"uint">,
  ],
  Node<"uint">
>(([projectedPixels, cameraOffsetXZ, previousState]) => {
  const previousLod = previousState.shiftRight(uint(8)).bitAnd(uint(3));
  const hasPreviousVisibility = previousState.bitAnd(uint(255)).greaterThan(0);
  const lodRoll = hash(instanceIndex.add(3571)).sub(0.5);
  const thresholdVariation = lodRoll.mul(LOD_THRESHOLD_VARIATION * 2).add(1);
  const highHysteresis = mix(
    1 + LOD_HYSTERESIS,
    1 - LOD_HYSTERESIS,
    float(previousLod.equal(0)),
  );
  const midHysteresis = mix(
    1 + LOD_HYSTERESIS,
    1 - LOD_HYSTERESIS,
    float(previousLod.lessThanEqual(1)),
  );
  const highThreshold = uniforms.uLod0PixelHeight
    .mul(thresholdVariation)
    .mul(mix(1, highHysteresis, float(hasPreviousVisibility)));
  const midThreshold = uniforms.uLod1PixelHeight
    .mul(thresholdVariation)
    .mul(mix(1, midHysteresis, float(hasPreviousVisibility)));
  const hasHighDetail = step(highThreshold, projectedPixels);
  const hasMidDetail = max(hasHighDetail, step(midThreshold, projectedPixels));
  const sizeLod = uint(2).sub(uint(hasHighDetail)).sub(uint(hasMidDetail));
  const distanceSquared = cameraOffsetXZ.dot(cameraOffsetXZ);
  const distanceOffset = lodRoll.mul(LOD_DISTANCE_TRANSITION_METERS);
  const nearRadius = uniforms.uLod0Radius.add(distanceOffset).max(0);
  const midRadius = uniforms.uLod1Radius.add(distanceOffset).max(0);
  const distanceLod = uint(
    step(nearRadius.mul(nearRadius), distanceSquared).add(
      step(midRadius.mul(midRadius), distanceSquared),
    ),
  );
  const lod = sizeLod.toVar();
  If(distanceLod.greaterThan(sizeLod), () => {
    lod.assign(distanceLod);
  });
  return lod;
});

const reserveDrawSlots = Fn<
  [
    drawArguments: DrawArguments,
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
