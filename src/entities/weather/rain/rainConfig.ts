import { Vector2, Vector3 } from "three";
import { uniform } from "three/tsl";

export const uniforms = {
  uPlayerPosition: uniform(new Vector3()),
  uRainDistance: uniform(32),
  uActiveShare: uniform(0),
  uBend: uniform(new Vector2()),
  uStretch: uniform(1),
  uStreakLength: uniform(0.3),
  uSplashSize: uniform(0.1),
  uSplashOpacity: uniform(0.5),
  uOpacity: uniform(0.6),
  uColumnTop: uniform(0),
  uColumnBottom: uniform(0),
};

export const rainSettings = {
  bendRatio: 0.6,
};

const DROPS_PER_SIDE = 640;

export const config = {
  DROPS_PER_SIDE,
  POOL_SIZE: DROPS_PER_SIDE * DROPS_PER_SIDE,
  WORKGROUP_SIZE: 64,
  INDIRECT_ARGS_STRIDE: 5,
  STREAK_DRAW: 0,
  SPLASH_DRAW: 1,
  SPLASH_SEGMENTS: 4,
  HEAVY_RATE_IN_MILLIMETERS_PER_HOUR: 50,
  FALL_SPEED: 9,
  FALL_SPEED_VARIATION: 0.1,
  TOP_ABOVE_TERRAIN: 35,
  BEND_HEIGHT_IN_METERS: 20,
  BEND_RESPONSE_PER_SECOND: 2,
  LIGHT_RAIN_STRETCH: 0.6,
  HEAVY_RAIN_STRETCH: 1,
  DROP_STRETCH_VARIATION: 0.2,
  DROP_WIDTH: 0.01,
  SPLASH_SHARE: 0.5,
  SPLASH_SECONDS: { min: 0.12, max: 0.3 },
  SPLASH_SIZE: { min: 0.5, max: 1.6 },
  SPLASH_BRIGHTNESS: { min: 0.8, max: 1.5 },
  SPLASH_START_SIZE: 0.3,
  SPLASH_LIFT: 0.01,
  CROWN_RISE: 0.5,
  CROWN_RIM_START: 0.55,
  CROWN_RIM_WOBBLE: 0.35,
  EDGE_FADE_SHARE: 0.75,
  SOFT_DEPTH_IN_METERS: 0.15,
  SPLASH_DEPTH_TOLERANCE_IN_METERS: 0.3,
  NEAR_FADE_START_IN_METERS: 1,
  NEAR_FADE_END_IN_METERS: 4,
  SKY_LIGHT_RATIO: 0.6,
};
