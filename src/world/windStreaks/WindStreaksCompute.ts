import {
  abs,
  float,
  floor,
  Fn,
  hash,
  If,
  instanceIndex,
  instancedArray,
  Loop,
  max,
  mix,
  step,
  texture,
  uint,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import { Color, type Node } from "three/webgpu";
import {
  uGameDeltaTimeInSeconds,
  uGameTimeInSeconds,
} from "../../engine/loop/gameTime";
import { ComputeTasks } from "../../engine/render/compute/ComputeTask";
import { assets } from "../../engine/assets/Assets";
import { player } from "../player/Player";
import { realmConfig } from "../realmConfig";
import { sampleTerrainHeight } from "../terrain/heightfield";
import { weatherSystem } from "../weather/WeatherSystem";
import { wind } from "../weather/wind/Wind";

export const RIBBON_COUNT = 16;
export const RIBBON_SEGMENT_COUNT = 16;
export const FIELD_HALF_SIZE_IN_METERS = 100;
export const GROUND_CLEARANCE_IN_METERS = 2.5;
const GOLDEN_RATIO_CONJUGATE = 0.61803398875;
export const RIBBON_MAX_LENGTH_IN_METERS = 40;
export const RIBBON_HISTORY_SPACING_IN_METERS = 1.5;
export const RIBBON_HISTORY_COUNT =
  Math.ceil(
    (RIBBON_MAX_LENGTH_IN_METERS * 1.35) / RIBBON_HISTORY_SPACING_IN_METERS,
  ) + 2;
const INITIAL_HEAD_DISTANCE_IN_METERS =
  RIBBON_HISTORY_COUNT * RIBBON_HISTORY_SPACING_IN_METERS;
const HEIGHT_FOLLOW_RATE_PER_SECOND = 2.5;

export const ribbonUniforms = {
  uReset: uniform(0),
  uColor: uniform(new Color(0.68, 0.715, 0.687).convertSRGBToLinear()),
  uOpacity: uniform(0.12),
  uLengthInMeters: uniform(22),
  uWidthInMeters: uniform(0.4),
  uMaxHeightInMeters: uniform(8),
};

export class WindStreaksCompute extends ComputeTasks {
  // x -> head world x
  // y -> head world z
  // z -> accumulated path distance in meters
  // w -> smoothed world height in meters
  readonly data = instancedArray(RIBBON_COUNT, "vec4");
  // xy -> historical world xz, indexed by path distance
  readonly history = instancedArray(
    RIBBON_COUNT * RIBBON_HISTORY_COUNT,
    "vec2",
  );

  constructor() {
    super("WindRibbons");
  }

  readonly updateNodes = [
    Fn(() => {
      const { uReset, uMaxHeightInMeters } = ribbonUniforms;
      const state = this.data.element(instanceIndex);
      const headWorldXZ = state.xy;
      const headDistanceAlongWindInMeters = state.z;
      const smoothedWorldHeightInMeters = state.w;
      const deltaSeconds = uGameDeltaTimeInSeconds.clamp(0, 0.1);
      const forwardDirectionXZ = weatherSystem.uBlowDirection;
      const lateralDirectionXZ = vec2(
        forwardDirectionXZ.y.negate(),
        forwardDirectionXZ.x,
      );
      const windVelocityXZ = wind.sample(headWorldXZ).toVar();
      const displacementXZ = windVelocityXZ.mul(deltaSeconds).toVar();
      const movedHeadCenterWorldXZ = headWorldXZ.add(displacementXZ).toVar();
      const movedHeadDistanceAlongWindInMeters = headDistanceAlongWindInMeters
        .add(displacementXZ.length())
        .toVar();
      const offsetFromPlayerXZ = movedHeadCenterWorldXZ.sub(
        player.uPosition.xz,
      );
      const forwardDistanceInMeters =
        offsetFromPlayerXZ.dot(forwardDirectionXZ);
      const lateralDistanceInMeters = abs(
        offsetFromPlayerXZ.dot(lateralDirectionXZ),
      );
      const ribbonLengthInMeters = getRibbonLengthInMeters();
      const downstreamRecycleDistanceInMeters = ribbonLengthInMeters.add(
        FIELD_HALF_SIZE_IN_METERS,
      );
      const lateralRecycleDistanceInMeters = ribbonLengthInMeters.add(
        FIELD_HALF_SIZE_IN_METERS,
      );
      const downstreamRecycleFactor = step(
        downstreamRecycleDistanceInMeters,
        forwardDistanceInMeters,
      );
      const upstreamRecycleFactor = step(
        forwardDistanceInMeters,
        -FIELD_HALF_SIZE_IN_METERS,
      );
      const lateralRecycleFactor = step(
        lateralRecycleDistanceInMeters,
        lateralDistanceInMeters,
      );
      const forwardRecycleFactor = max(
        downstreamRecycleFactor,
        upstreamRecycleFactor,
      );
      const outsideFieldFactor = max(
        forwardRecycleFactor,
        lateralRecycleFactor,
      );
      const recycleFactor = max(outsideFieldFactor, uReset).toVar();

      const spawnSeed = floor(uGameTimeInSeconds).mul(RIBBON_COUNT);
      const forwardSpawnSample = float(instanceIndex)
        .div(RIBBON_COUNT)
        .add(hash(spawnSeed))
        .fract();
      const lateralSpawnSample = float(instanceIndex)
        .mul(GOLDEN_RATIO_CONJUGATE)
        .add(hash(spawnSeed.add(48)))
        .fract();
      const initialSpawnHalfSizeInMeters = float(90);
      const initialForwardDistanceInMeters = mix(
        initialSpawnHalfSizeInMeters.negate(),
        initialSpawnHalfSizeInMeters,
        forwardSpawnSample,
      );
      const spawnForwardDistanceInMeters = mix(
        -FIELD_HALF_SIZE_IN_METERS,
        initialForwardDistanceInMeters,
        uReset,
      );
      const lateralSpawnHalfSizeInMeters = float(85);
      const spawnLateralDistanceInMeters = mix(
        lateralSpawnHalfSizeInMeters.negate(),
        lateralSpawnHalfSizeInMeters,
        lateralSpawnSample,
      );
      const spawnHeadWorldXZ = player.uPosition.xz
        .add(forwardDirectionXZ.mul(spawnForwardDistanceInMeters))
        .add(lateralDirectionXZ.mul(spawnLateralDistanceInMeters));
      const nextHeadWorldXZ = mix(
        movedHeadCenterWorldXZ,
        spawnHeadWorldXZ,
        recycleFactor,
      ).toVar();
      const nextHeadDistanceAlongWindInMeters = mix(
        movedHeadDistanceAlongWindInMeters,
        INITIAL_HEAD_DISTANCE_IN_METERS,
        recycleFactor,
      ).toVar();

      const historyStartIndex = instanceIndex.mul(RIBBON_HISTORY_COUNT);
      If(recycleFactor.greaterThan(0), () => {
        const spawnVelocityXZ = wind.sample(nextHeadWorldXZ).toVar();
        const spawnSpeedInMetersPerSecond = spawnVelocityXZ.length();
        const spawnDirectionXZ = mix(
          weatherSystem.uBlowDirection,
          spawnVelocityXZ.div(spawnSpeedInMetersPerSecond.max(1e-5)),
          step(1e-5, spawnSpeedInMetersPerSecond),
        ).toVar();

        Loop({ start: 0, end: RIBBON_HISTORY_COUNT, type: "uint" }, ({ i }) => {
          const historyIndex = uint(RIBBON_HISTORY_COUNT)
            .sub(i)
            .mod(RIBBON_HISTORY_COUNT);
          const distanceBehindHeadInMeters = float(i).mul(
            RIBBON_HISTORY_SPACING_IN_METERS,
          );
          const sampleWorldXZ = nextHeadWorldXZ.sub(
            spawnDirectionXZ.mul(distanceBehindHeadInMeters),
          );
          this.history
            .element(historyStartIndex.add(historyIndex))
            .assign(sampleWorldXZ);
        });
      }).Else(() => {
        const previousSampleIndex = uint(
          floor(
            headDistanceAlongWindInMeters.div(RIBBON_HISTORY_SPACING_IN_METERS),
          ),
        );
        const currentSampleIndex = uint(
          floor(
            movedHeadDistanceAlongWindInMeters.div(
              RIBBON_HISTORY_SPACING_IN_METERS,
            ),
          ),
        );
        const crossedSampleCount = currentSampleIndex.sub(previousSampleIndex);
        const displacementLengthInMeters = displacementXZ.length();

        Loop({ start: 0, end: crossedSampleCount, type: "uint" }, ({ i }) => {
          const sampleIndex = previousSampleIndex.add(i).add(1);
          const sampleDistanceInMeters = float(sampleIndex).mul(
            RIBBON_HISTORY_SPACING_IN_METERS,
          );
          const distanceFromPreviousHeadInMeters = sampleDistanceInMeters.sub(
            headDistanceAlongWindInMeters,
          );
          const sampleProgress = distanceFromPreviousHeadInMeters
            .div(displacementLengthInMeters.max(1e-5))
            .clamp();
          const sampleWorldXZ = mix(
            headWorldXZ,
            movedHeadCenterWorldXZ,
            sampleProgress,
          );
          const historyIndex = sampleIndex.mod(RIBBON_HISTORY_COUNT);
          this.history
            .element(historyStartIndex.add(historyIndex))
            .assign(sampleWorldXZ);
        });
      });

      const surfaceHeightInMeters = sampleRibbonSurfaceHeight(nextHeadWorldXZ);
      const heightSeed = hash(instanceIndex.add(60));
      const maxCruiseHeightInMeters = max(
        uMaxHeightInMeters,
        GROUND_CLEARANCE_IN_METERS,
      );
      const cruiseHeightInMeters = mix(
        GROUND_CLEARANCE_IN_METERS,
        maxCruiseHeightInMeters,
        heightSeed.mul(heightSeed),
      );
      const targetWorldHeightInMeters =
        surfaceHeightInMeters.add(cruiseHeightInMeters);
      const heightFollowFactor = deltaSeconds
        .mul(HEIGHT_FOLLOW_RATE_PER_SECOND)
        .min(1);
      const movedWorldHeightInMeters = mix(
        smoothedWorldHeightInMeters,
        targetWorldHeightInMeters,
        heightFollowFactor,
      );
      const nextWorldHeightInMeters = mix(
        movedWorldHeightInMeters,
        targetWorldHeightInMeters,
        recycleFactor,
      );
      state.assign(
        vec4(
          nextHeadWorldXZ,
          nextHeadDistanceAlongWindInMeters,
          nextWorldHeightInMeters,
        ),
      );
    })().compute(RIBBON_COUNT, [16]),
  ];
}

export const getRibbonLengthInMeters = Fn(() =>
  ribbonUniforms.uLengthInMeters.mul(
    mix(0.65, 1.35, hash(instanceIndex.add(36))),
  ),
);

export const sampleRibbonSurfaceHeight = Fn<
  [positionWorldXZ: Node<"vec2">],
  Node<"float">
>(([positionWorldXZ]) => {
  const halfMapSizeInMeters = float(realmConfig.HALF_MAP_SIZE);
  const insideHeightmapFactor = step(
    max(abs(positionWorldXZ.x), abs(positionWorldXZ.y)),
    halfMapSizeInMeters,
  );
  const clampedPositionWorldXZ = positionWorldXZ.clamp(
    halfMapSizeInMeters.negate(),
    halfMapSizeInMeters,
  );
  const heightfield = texture(assets.resources.heightfield.texture);
  const terrainHeightInMeters = sampleTerrainHeight(
    clampedPositionWorldXZ,
    heightfield,
  );
  return max(terrainHeightInMeters, 0).mul(insideHeightmapFactor);
});
