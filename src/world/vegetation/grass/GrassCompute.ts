import { Color, Vector2, Vector3 } from "three";
import {
  atomicAdd,
  atomicLoad,
  atomicStore,
  EPSILON,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  inverseSqrt,
  Loop,
  max,
  min,
  mix,
  mod,
  packHalf2x16,
  Return,
  sin,
  smoothstep,
  step,
  storage,
  texture,
  uint,
  uniform,
  uniformArray,
  unpackHalf2x16,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  IndirectStorageBufferAttribute,
  type Node,
  type StorageBufferNode,
  type TextureNode,
} from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { computeSphereFrustumVisibility } from "../../../engine/render/shaderLibrary/frustum";
import { computeGust } from "../../Wind";
import {
  computeMapUvByPosition,
  sampleTerrainHeight,
} from "../../terrain/heightfield";

const getBladeIndexCount = (segments: number) =>
  Math.max(0, segments - 1) * 6 + 3;

const getDrawProfile = (segments: number) => ({
  segments,
  indexCount: getBladeIndexCount(segments),
});

export const BLADE_HEIGHT = 1.75;
export const TILE_SIZE = 130;
export const LOD_DRAW_PROFILES = [6, 4, 2].map(getDrawProfile);
const BLADES_PER_CLUMP = 8;
const CLUMPS_PER_SIDE = 8 * 50;
export const CLUMP_COUNT = CLUMPS_PER_SIDE * CLUMPS_PER_SIDE;
export const BLADE_COUNT = CLUMP_COUNT * BLADES_PER_CLUMP;
const CLUMP_SPACING = TILE_SIZE / CLUMPS_PER_SIDE;
export const CLUMP_LOCAL_RADIUS = CLUMP_SPACING * 0.6;
const MAX_LEAN_PER_BLADE_LENGTH = 0.85;

export const LOD_COUNT = LOD_DRAW_PROFILES.length;
const LOD_HYSTERESIS = 0.1;
const LOD_DISTANCE_TRANSITION_METERS = 4;
const LOD_THRESHOLD_VARIATION = 0.1;
// indexCount, instanceCount, firstIndex, baseVertex, firstInstance
export const INDIRECT_ARGS_STRIDE = 5;
const INDEX_COUNT_INDEX = 0;
export const INSTANCE_COUNT_INDEX = 1;
const FIRST_INSTANCE_INDEX = 4;
export const TILE_HALF_SIZE = TILE_SIZE / 2;
const WORKGROUP_SIZE = 64;
export const WIND_RESPONSE_SECONDS = 0.15;
const MIN_VISIBLE_SCALE = 0.15;
const EDGE_GROWTH = { sparse: 0.05, full: 0.22 };
const STOCHASTIC_HYSTERESIS = 0.11;
const BLADE_HEIGHT_VARIATION = 0.3;
export const TRAIL_MAX_SWEEP = 3;
const PATCH_DETAIL_REPEAT = 5;
export const BEND_CONTROL_POINT = 0.4;
const MAX_REACH_PER_BLADE_LENGTH = Math.hypot(1, MAX_LEAN_PER_BLADE_LENGTH);
const CULL_PADDING = 0.5;

export const grassUniforms = {
  uLod0Radius: uniform(15),
  uLod1Radius: uniform(25),
  uLod0PixelHeight: uniform(256),
  uLod1PixelHeight: uniform(128),
  uLodPixelScale: uniform(1),
  uLodViewDirection: uniform(new Vector3(0, 0, -1)),
  uLodNearPlane: uniform(0.5),
  uLodDebugEnabled: uniform(0),
  uLodDebugColors: uniformArray(
    [new Color("green"), new Color("blue"), new Color("red")],
    "color" as const,
  ),

  uPlayerPosition: uniform(new Vector3(0, 0, 0)),
  uRenderCameraPosition: uniform(new Vector3()),
  uIsGrounded: uniform(false),
  uDirectionalWind: uniform(new Vector2()),

  uBladeWidth: uniform(0.075),
  uWidthFarGain: uniform(4),
  uWidthNearRadius: uniform(15),
  uWidthFarRadius: uniform(45),

  uBladeMinScale: uniform(0.75),
  uBladeMaxScale: uniform(2),

  uTuftSpread: uniform(0.25),
  uBladeDroop: uniform(0.5),

  uAmbientAmount: uniform(1),
  uAmbientSpeed: uniform(1.6),
  uAmbientPhase: uniform(0),
  uDirectionalStrength: uniform(4.5),

  uTrailRadius: uniform(0.65),
  uTrailRemainingHeight: uniform(0.15),
  uTrailRecoverySeconds: uniform(3),
  uTrailStart: uniform(new Vector2(0, 0)),
  uTrailDelta: uniform(0),

  uBendDropStrength: uniform(1.3),

  uBaseColorDark: uniform(new Color(0.12, 0.15, 0.07).convertSRGBToLinear()),
  uBaseColor: uniform(new Color(0.2, 0.38, 0.19).convertSRGBToLinear()),
  uTipColor: uniform(new Color(0.46, 0.49, 0.37).convertSRGBToLinear()),
  uWarmColor: uniform(new Color(0.46, 0.4, 0.21).convertSRGBToLinear()),
  uRustColor: uniform(new Color(0.38, 0.19, 0.11).convertSRGBToLinear()),
  uColorMixFactor: uniform(0.22),
  uColorVariationStrength: uniform(0.32),
  uBladeToneVariation: uniform(0.18),
  uWarmVariationStrength: uniform(0.48),
  uRustVariationStrength: uniform(0.21),

  uAoScale: uniform(1.75),
  uAoRimSmoothness: uniform(5),
  uAoRadius: uniform(65),

  uDiffuseContrast: uniform(0.5),
  uLightExposure: uniform(1.15),
  uHighlightStrength: uniform(0.02),
  uBacklightStrength: uniform(0.13),
  uTuftRoundness: uniform(0.6),
  uWindExposure: uniform(0.35),
  uWidthRoundness: uniform(0.8),

  uFullDensityRadius: uniform(18),
  uDensityFalloffRadius: uniform(55),
  uFarDensity: uniform(0.0625),
  uProjectedHeightMin: uniform(0.01),
  uProjectedHeightFull: uniform(0.04),

  uBaseBending: uniform(2.5),
  uSpriteRotationRandomness: uniform(0.05),
};

const visibilityLayout = {
  bladeMask: 0xff,
  lodShift: 8,
  lodMask: 0x3,
  offsetShift: 10,
  offsetMask: 0x1fffff,
  activeBit: 0x80000000,
  inactiveMask: 0x7fffffff,
} as const;

type ClumpRootBuffer = StorageBufferNode<"vec4">;
type ClumpGrowthBuffer = StorageBufferNode<"vec2">;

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
  private readonly noise;

  constructor() {
    this.indirectDrawAttribute.name = "grass.indirectDrawArguments";
    this.data1.value.name = "grass.clumpRoots";
    this.data2.value.name = "grass.clumpGrowth";
    this.data3.value.name = "grass.clumpVisibility";
    this.data4.value.name = "grass.clumpCrush";
    this.data5.value.name = "grass.blades";
    this.data6.value.name = "grass.visibleIndices";

    this.terrainMasks = texture(assets.resources.terrainMasks);
    this.noise = texture(assets.resources.noise);
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = this.initClumps().compute(CLUMP_COUNT, workgroup);
    this.computeUpdate = this.updateClumps().compute(CLUMP_COUNT, workgroup);
    this.computeCompact = this.compactVisibleBlades().compute(
      CLUMP_COUNT,
      workgroup,
    );
    this.computeResetInstanceCount = this.resetInstanceCounts().compute(1, [1]);
  }

  private initClumps = Fn(() => {
    const rootXZ = computeClumpRoot(grassUniforms.uPlayerPosition.xz).toVar();
    placeClump(
      this.data1,
      this.data2,
      rootXZ,
      this.terrainMasks,
      this.noise,
      texture(assets.resources.heightfield.texture),
    );
  });

  private updateClumps = Fn(() => {
    const clumpRoot = this.data1.element(instanceIndex);
    const growth = this.data2.element(instanceIndex);
    const visibility = this.data3.element(instanceIndex);
    visibility.assign(visibility.bitAnd(uint(visibilityLayout.inactiveMask)));
    const crush = this.data4.element(instanceIndex);

    const gridStart = computeGridOriginCell(
      grassUniforms.uPlayerPosition.xz,
    ).mul(CLUMP_SPACING);
    const gridOffset = clumpRoot.xy.sub(gridStart);
    const isPastGridStart = step(0, min(gridOffset.x, gridOffset.y));
    const isBeforeGridEnd = step(max(gridOffset.x, gridOffset.y), TILE_SIZE);

    If(isPastGridStart.mul(isBeforeGridEnd).equal(0), () => {
      placeClump(
        this.data1,
        this.data2,
        computeClumpRoot(grassUniforms.uPlayerPosition.xz),
        this.terrainMasks,
        this.noise,
        texture(assets.resources.heightfield.texture),
      );
      visibility.assign(uint(0));
      crush.assign(0);
    });

    const rootXZ = clumpRoot.xy.toVar();
    const trailContact = computeTrailContact(rootXZ);
    const trailRecovery = grassUniforms.uTrailDelta.div(
      grassUniforms.uTrailRecoverySeconds,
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
    const maxBladeWidth = grassUniforms.uBladeWidth.mul(
      grassUniforms.uWidthFarGain,
    );
    const boundsRadius = maxBladeReach
      .add(maxBladeWidth)
      .add(CLUMP_LOCAL_RADIUS);
    const isInFrustum = computeSphereFrustumVisibility(
      clumpPosition,
      boundsRadius.add(CULL_PADDING),
      stage.uMainCameraFrustumPlanes,
    );
    const hasGrass = step(MIN_VISIBLE_SCALE, maxBladeScale);

    If(isInFrustum.mul(hasGrass).equal(0), () => {
      Return();
    });

    const playerOffset = rootXZ.sub(grassUniforms.uPlayerPosition.xz);
    const edgeDensity = smoothstep(
      EDGE_GROWTH.sparse,
      EDGE_GROWTH.full,
      growth.x,
    );
    const playerDistanceSquared = playerOffset.dot(playerOffset);
    const densityKeep = computeDensityKeep(playerDistanceSquared)
      .mul(edgeDensity)
      .toVar();
    const cameraOffset = clumpPosition.sub(stage.uMainCameraPosition).toVar();
    const inverseCameraDistance = inverseSqrt(
      max(cameraOffset.dot(cameraOffset), EPSILON),
    );
    const projectedHeightBase = stage.uMainCameraFy
      .mul(BLADE_HEIGHT)
      .mul(inverseCameraDistance)
      .toVar();

    const previousVisibleBits = visibility.toVar();
    const visibleBits = uint(0).toVar();
    const visibleBladeCount = uint(0).toVar();
    const tallestVisibleScale = float(0).toVar();
    const gust = computeGust(rootXZ, this.noise).toVar();
    const ambientPush = computeAmbientPush(rootXZ, gust).toVar();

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
          const crushedScale = fullScale.mul(
            grassUniforms.uTrailRemainingHeight,
          );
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
            ambientPush,
            gust,
            computeWindResponse(bladeScale),
            bladeSeed,
          ).toVar();
          const pushXZ = restLean.add(windPush).toVar();
          const leanLimit = computeLeanLimit(pushXZ, bladeScale).toVar();

          const viewDirectionXZ = grassUniforms.uRenderCameraPosition.xz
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
      cameraOffset.dot(grassUniforms.uLodViewDirection),
      grassUniforms.uLodNearPlane,
    );
    const projectedPixels = tallestVisibleScale
      .mul(BLADE_HEIGHT)
      .mul(grassUniforms.uLodPixelScale)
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
  });

  private compactVisibleBlades = Fn(() => {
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
  });

  private resetInstanceCounts = Fn(() => {
    Loop({ start: 0, end: LOD_COUNT, type: "uint" }, ({ i: lodIndex }) => {
      const instanceCountIndex = lodIndex
        .mul(INDIRECT_ARGS_STRIDE)
        .add(INSTANCE_COUNT_INDEX);
      atomicStore(this.data7.element(instanceCountIndex), 0);
    });
  });
}

const getBladeIndex = Fn<[bladeSlot: Node<"uint">], Node<"uint">>(
  ([bladeSlot]) => bladeSlot.mul(CLUMP_COUNT).add(instanceIndex),
);

const computeDensityKeep = Fn<
  [playerDistanceSquared: Node<"float">],
  Node<"float">
>(([playerDistanceSquared]) => {
  const { uFullDensityRadius, uDensityFalloffRadius, uFarDensity } =
    grassUniforms;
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
    grassUniforms.uProjectedHeightMin,
    grassUniforms.uProjectedHeightFull,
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
    const { uTrailStart, uTrailRadius, uPlayerPosition } = grassUniforms;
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
    return float(1).sub(trailFalloff).mul(float(grassUniforms.uIsGrounded));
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

const packBlade = Fn<
  [leanXZ: Node<"vec2">, scale: Node<"float">, windProjection: Node<"float">],
  Node<"uvec2">
>(([leanXZ, scale, windProjection]) => {
  const packedLean = uint(0).toVar();
  const packedScale = uint(0).toVar();
  packedLean.assign(packHalf2x16(leanXZ));
  packedScale.assign(packHalf2x16(vec2(scale, windProjection)));
  return uvec2(packedLean, packedScale);
});

export const unpackBladeLean = Fn<[blade: Node<"uvec2">], Node<"vec2">>(
  ([blade]) => {
    const leanXZ = vec2(0).toVar();
    leanXZ.assign(unpackHalf2x16(blade.x));
    return leanXZ;
  },
);

export const unpackBladeScale = Fn<[blade: Node<"uvec2">], Node<"vec2">>(
  ([blade]) => {
    const scale = vec2(0).toVar();
    scale.assign(unpackHalf2x16(blade.y));
    return scale;
  },
);

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const CLUMP_ORIENTATION_COUNT = 4;

const BLADE_LOCAL_OFFSETS: Vector2[] = [];
for (
  let index = 0;
  index < CLUMP_ORIENTATION_COUNT * BLADES_PER_CLUMP;
  index++
) {
  const orientation = Math.floor(index / BLADES_PER_CLUMP);
  const bladeSlot = index % BLADES_PER_CLUMP;
  const discRadius = Math.sqrt((bladeSlot + 0.5) / BLADES_PER_CLUMP);
  const discAngle = bladeSlot * GOLDEN_ANGLE + orientation * Math.PI * 0.5;
  const offset = new Vector2(Math.cos(discAngle), Math.sin(discAngle));
  BLADE_LOCAL_OFFSETS.push(
    offset.multiplyScalar(discRadius * CLUMP_LOCAL_RADIUS),
  );
}
const bladeLocalOffsets = uniformArray<"vec2">(BLADE_LOCAL_OFFSETS, "vec2");

const computeClumpHeight = Fn<
  [maskGrowth: Node<"float">, lushness: Node<"float">],
  Node<"float">
>(([maskGrowth, lushness]) => {
  const patchHeight = mix(
    grassUniforms.uBladeMinScale,
    grassUniforms.uBladeMaxScale,
    lushness,
  );
  return maskGrowth.mul(patchHeight);
});

const computeBladeScale = Fn<
  [clumpHeight: Node<"float">, bladeIndex: Node<"uint">],
  Node<"float">
>(([clumpHeight, bladeIndex]) => {
  const heightRoll = hash(bladeIndex.add(7919));
  const heightVariation = mix(
    1 - BLADE_HEIGHT_VARIATION,
    1 + BLADE_HEIGHT_VARIATION,
    heightRoll,
  );
  return clumpHeight.mul(heightVariation);
});

export const getBladeLocalOffset = Fn<
  [bladeSlot: Node<"uint">, clumpIndex: Node<"uint">],
  Node<"vec2">
>(([bladeSlot, clumpIndex]) => {
  const orientationRoll = hash(clumpIndex.add(8371));
  const orientation = uint(orientationRoll.mul(CLUMP_ORIENTATION_COUNT));
  const offsetIndex = orientation.mul(BLADES_PER_CLUMP).add(bladeSlot);
  return bladeLocalOffsets.element(offsetIndex);
});

const computeWindResponse = Fn<[bladeScale: Node<"float">], Node<"float">>(
  ([bladeScale]) => {
    const relativeHeight = bladeScale.div(grassUniforms.uBladeMaxScale).clamp();
    return relativeHeight.mul(relativeHeight);
  },
);

const computeRestLean = Fn<
  [
    clumpRadial: Node<"vec2">,
    bladeScale: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([clumpRadial, bladeScale, bladeSeed]) => {
  const tuftSpread = clumpRadial.mul(grassUniforms.uTuftSpread);
  const droopDirection = vec2(
    bladeSeed.mul(73.1).fract(),
    bladeSeed.mul(19.7).fract(),
  ).sub(0.5);
  const bladeDroop = droopDirection
    .mul(droopDirection.length())
    .mul(grassUniforms.uBladeDroop);
  return tuftSpread.add(bladeDroop).mul(bladeScale);
});

const computeLeanLimit = Fn<
  [pushXZ: Node<"vec2">, bladeScale: Node<"float">],
  Node<"float">
>(([pushXZ, bladeScale]) => {
  const maxLean = bladeScale.mul(BLADE_HEIGHT * MAX_LEAN_PER_BLADE_LENGTH);
  const pushPerMaxLeanSquared = pushXZ.dot(pushXZ).div(maxLean.mul(maxLean));
  return inverseSqrt(pushPerMaxLeanSquared.add(1));
});

const selectClumpLod = Fn<
  [
    projectedPixels: Node<"float">,
    cameraOffsetXZ: Node<"vec2">,
    previousState: Node<"uint">,
  ],
  Node<"uint">
>(([projectedPixels, cameraOffsetXZ, previousState]) => {
  const previousLod = previousState
    .shiftRight(uint(visibilityLayout.lodShift))
    .bitAnd(uint(visibilityLayout.lodMask));
  const hasPreviousVisibility = previousState
    .bitAnd(uint(visibilityLayout.bladeMask))
    .greaterThan(0);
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
  const highThreshold = grassUniforms.uLod0PixelHeight
    .mul(thresholdVariation)
    .mul(mix(1, highHysteresis, float(hasPreviousVisibility)));
  const midThreshold = grassUniforms.uLod1PixelHeight
    .mul(thresholdVariation)
    .mul(mix(1, midHysteresis, float(hasPreviousVisibility)));
  const hasHighDetail = step(highThreshold, projectedPixels);
  const hasMidDetail = max(hasHighDetail, step(midThreshold, projectedPixels));
  const sizeLod = uint(2).sub(uint(hasHighDetail)).sub(uint(hasMidDetail));
  const distanceSquared = cameraOffsetXZ.dot(cameraOffsetXZ);
  const distanceOffset = lodRoll.mul(LOD_DISTANCE_TRANSITION_METERS);
  const nearRadius = grassUniforms.uLod0Radius.add(distanceOffset).max(0);
  const midRadius = grassUniforms.uLod1Radius.add(distanceOffset).max(0);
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

const computeGridOriginCell = Fn<[playerXZ: Node<"vec2">], Node<"vec2">>(
  ([playerXZ]) => {
    const playerCell = floor(playerXZ.div(CLUMP_SPACING));
    return playerCell.sub(CLUMPS_PER_SIDE / 2);
  },
);

const computeClumpRoot = Fn<[playerXZ: Node<"vec2">], Node<"vec2">>(
  ([playerXZ]) => {
    const clumpIndex = float(instanceIndex);
    const row = floor(clumpIndex.div(CLUMPS_PER_SIDE));
    const column = clumpIndex.mod(CLUMPS_PER_SIDE);
    const slot = vec2(column, row);

    const gridOrigin = computeGridOriginCell(playerXZ);
    const cellFromOrigin = mod(slot.sub(gridOrigin), CLUMPS_PER_SIDE);
    const cell = gridOrigin.add(cellFromOrigin);

    const jitter = vec2(
      hash(instanceIndex.add(4321)),
      hash(instanceIndex.add(1234)),
    );
    return cell.add(jitter).mul(CLUMP_SPACING);
  },
);

const placeClump = Fn<
  [
    clumpRoots: ClumpRootBuffer,
    clumpGrowth: ClumpGrowthBuffer,
    rootXZ: Node<"vec2">,
    terrainMasks: TextureNode,
    noise: TextureNode,
    heightfield: TextureNode,
  ],
  void
>(([clumpRoots, clumpGrowth, rootXZ, terrainMasks, noise, heightfield]) => {
  const mapUv = computeMapUvByPosition(rootXZ);
  const terrainHeight = sampleTerrainHeight(rootXZ, heightfield);
  const terrainMask = terrainMasks.sample(mapUv);
  const grassDensity = terrainMask.r;
  const grassMask = terrainMask.g;
  const densityRoll = hash(instanceIndex.add(2718));
  const isGrown = step(densityRoll, grassDensity);
  const maskHeight = grassMask.sub(0.25).div(0.75).clamp();
  const maskGrowth = maskHeight.mul(isGrown);

  const patchUv = rootXZ.div(TILE_SIZE);
  const patchDetailUv = patchUv.mul(PATCH_DETAIL_REPEAT);
  const patchNoise = noise.sample(patchUv).g;
  const patchDetailNoise = noise.sample(patchDetailUv).g;
  const blendedPatchNoise = mix(patchNoise, patchDetailNoise, 0.5);
  const lushness = smoothstep(0.38, 0.62, blendedPatchNoise).toVar();
  const dryness = float(1).sub(lushness).mul(maskGrowth);

  clumpRoots
    .element(instanceIndex)
    .assign(vec4(rootXZ, terrainHeight, dryness));
  clumpGrowth.element(instanceIndex).assign(vec2(maskGrowth, lushness));
}, "void");

const SWELL_WAVE_VECTOR = vec2(0.08, -0.42);
const RIPPLE_WAVE_VECTOR = vec2(0.26, -0.24);
const RIPPLE_PHASE_RATE = 0.71;
const SWELL_PHASE_MODULATION = 0.45;
const AMBIENT_PUSH_AMPLITUDE = vec2(0.264, -0.6);
const GUST_AMBIENT_MIN = 0.45;
const GUST_AMBIENT_MAX = 0.9;

const computeAmbientPush = Fn<
  [clumpXZ: Node<"vec2">, gust: Node<"float">],
  Node<"vec2">
>(([clumpXZ, gust]) => {
  const phase = grassUniforms.uAmbientPhase;
  const swellPhase = clumpXZ.dot(SWELL_WAVE_VECTOR).sub(phase);
  const ripplePhase = clumpXZ
    .dot(RIPPLE_WAVE_VECTOR)
    .sub(phase.mul(RIPPLE_PHASE_RATE));
  const ripple = sin(ripplePhase);
  const swell = sin(swellPhase.add(ripple.mul(SWELL_PHASE_MODULATION)));
  const gustStrength = mix(GUST_AMBIENT_MIN, GUST_AMBIENT_MAX, gust);
  return vec2(ripple, swell)
    .mul(AMBIENT_PUSH_AMPLITUDE)
    .mul(grassUniforms.uAmbientAmount)
    .mul(gustStrength);
});

const computeWindPush = Fn<
  [
    ambientPush: Node<"vec2">,
    gust: Node<"float">,
    windResponse: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([ambientPush, gust, windResponse, bladeSeed]) => {
  const bladeStrength = mix(0.7, 1.3, bladeSeed);
  const directionalAmount = grassUniforms.uDirectionalStrength
    .mul(gust)
    .mul(bladeStrength);
  const directionalWind = grassUniforms.uDirectionalWind;
  const crossWind = vec2(directionalWind.y.negate(), directionalWind.x);
  const gustWind = directionalWind.add(crossWind.mul(gust.sub(0.5).mul(0.3)));
  const directionalPush = gustWind.mul(directionalAmount);

  return ambientPush.add(directionalPush).mul(windResponse);
});
