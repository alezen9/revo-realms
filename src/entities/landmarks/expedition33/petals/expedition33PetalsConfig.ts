import { Color, Vector3 } from "three";
import { uniform } from "three/tsl";

const PETAL_COUNT = 256;
const PETAL_WORKGROUP_SIZE = 64;

export const petalConfig = {
  COUNT: PETAL_COUNT,
  WORKGROUP_SIZE: PETAL_WORKGROUP_SIZE,
  MIN_SHED_WIDTH_RATIO: 0.55,
  MIN_LIFE_SECONDS: 6,
  MAX_LIFE_SECONDS: 9,
  FADE_IN_END: 0.05,
  FADE_OUT_START: 0.6,
  MIN_SWAY_FREQUENCY: 1.2,
  MAX_SWAY_FREQUENCY: 2.2,
  REACH: 30,
};

export const petalUniforms = {
  uDelta: uniform(0),
  uCanShed: uniform(false),
  uFlagOrigin: uniform(new Vector3()),
  uShedSeed: uniform(0, "uint"),
  uCalmShedRate: uniform(0.008),
  uWindShedRate: uniform(0.0032),
  uShedWindSpeed: uniform(4),
  uWindCatch: uniform(0.5),
  uFallSpeed: uniform(0.3),
  uSway: uniform(0.5),
  uSpin: uniform(1.6),
  uAirDrag: uniform(1.5),
  uSize: uniform(0.21),
  uBordeaux: uniform(new Color(0x6a0d1d)),
  uWhite: uniform(new Color(0.9, 0.9, 0.9)),
  uWhiteShare: uniform(1 / 6),
};
