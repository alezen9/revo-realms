import { Color, Vector2, Vector3 } from "three";
import { uniform, uniformArray } from "three/tsl";

const getBladeIndexCount = (segments: number) =>
  Math.max(0, segments - 1) * 6 + 3;

const getDrawProfile = (segments: number) => ({
  segments,
  indexCount: getBladeIndexCount(segments),
});

const BLADE_HEIGHT = 1.75;
const TILE_SIZE = 130;
const LOD_DRAW_PROFILES = [6, 4, 2].map(getDrawProfile);
const BLADES_PER_CLUMP = 8;
const CLUMPS_PER_SIDE = 8 * 50;
const CLUMP_COUNT = CLUMPS_PER_SIDE * CLUMPS_PER_SIDE;
const BLADE_COUNT = CLUMP_COUNT * BLADES_PER_CLUMP;
const CLUMP_SPACING = TILE_SIZE / CLUMPS_PER_SIDE;
const CLUMP_LOCAL_RADIUS = CLUMP_SPACING * 0.6;
const MAX_LEAN_PER_BLADE_LENGTH = 0.85;

export const config = {
  LOD_DRAW_PROFILES,
  LOD_COUNT: LOD_DRAW_PROFILES.length,
  LOD_HYSTERESIS: 0.1,
  LOD_DISTANCE_TRANSITION_METERS: 4,
  LOD_THRESHOLD_VARIATION: 0.1,
  // indexCount, instanceCount, firstIndex, baseVertex, firstInstance
  INDIRECT_ARGS_STRIDE: 5,
  INDEX_COUNT_INDEX: 0,
  INSTANCE_COUNT_INDEX: 1,
  FIRST_INSTANCE_INDEX: 4,
  BLADE_HEIGHT,
  TILE_SIZE,
  TILE_HALF_SIZE: TILE_SIZE / 2,
  BLADES_PER_CLUMP,
  CLUMPS_PER_SIDE,
  CLUMP_COUNT,
  BLADE_COUNT,
  CLUMP_SPACING,
  CLUMP_LOCAL_RADIUS,
  WORKGROUP_SIZE: 64,
  WIND_RESPONSE_SECONDS: 0.15,
  MIN_VISIBLE_SCALE: 0.15,
  STOCHASTIC_HYSTERESIS: 0.11,
  BLADE_HEIGHT_VARIATION: 0.3,
  TRAIL_MAX_SWEEP: 3,
  PATCH_DETAIL_REPEAT: 5,
  BEND_CONTROL_POINT: 0.4,
  MAX_LEAN_PER_BLADE_LENGTH,
  MAX_REACH_PER_BLADE_LENGTH: Math.hypot(1, MAX_LEAN_PER_BLADE_LENGTH),
};

export type GrassConfig = typeof config;

export const uniforms = {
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

  uBladeWidth: uniform(0.06),
  uWidthFarGain: uniform(4),
  uWidthNearRadius: uniform(15),
  uWidthFarRadius: uniform(45),

  uBladeMinScale: uniform(0.75),
  uBladeMaxScale: uniform(2),

  uTuftSpread: uniform(0.25),
  uBladeDroop: uniform(0.5),

  uAmbientAmount: uniform(1),
  uAmbientSpeed: uniform(2.2),
  uAmbientPhase: uniform(0),
  uDirectionalStrength: uniform(4.5),
  uGustTravelSpeed: uniform(7.5),
  uGustTravel: uniform(new Vector2(0, 0)),
  uGustSize: uniform(8),
  uGustContrast: uniform(1),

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

export type GrassUniforms = typeof uniforms;
