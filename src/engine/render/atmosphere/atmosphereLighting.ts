import { Color, MathUtils } from "three";
import { SUN_ENERGY } from "./luts/atmosphereMedium";

const GROUND_ALBEDO = new Color(0.22, 0.2, 0.15);
const SUN_SET_DEGREES = 3.5;
const MOON_ENERGY = 0.35;
const GOLDEN_HOUR_SATURATION = 0.15;
const DAYLIGHT_IRRADIANCE = 7;
const DAYLIGHT_EXPOSURE = 0.2;
const MAX_EXPOSURE = 2;
// half adaptation: darker light still reads darker, just not as much
const EXPOSURE_ADAPTATION = 0.5;

const getLuminance = ({ r, g, b }: Color) =>
  r * 0.2126 + g * 0.7152 + b * 0.0722;

export const createLightingState = () => ({
  sunColor: new Color(),
  skyColor: new Color(),
  fogColor: new Color(),
  cloudSunlight: 1,
});

export type LightingState = ReturnType<typeof createLightingState>;

export const readSkyCapture = (
  pixels: ArrayLike<number>,
  state: LightingState,
) => {
  state.sunColor.fromArray(pixels, 0);
  state.skyColor.fromArray(pixels, 4);
  state.fogColor.fromArray(pixels, 8);
  state.cloudSunlight = pixels[12];
};

export const blendLighting = (
  current: LightingState,
  target: LightingState,
  blend: number,
) => {
  current.sunColor.lerp(target.sunColor, blend);
  current.skyColor.lerp(target.skyColor, blend);
  current.fogColor.lerp(target.fogColor, blend);
  current.cloudSunlight = MathUtils.lerp(
    current.cloudSunlight,
    target.cloudSunlight,
    blend,
  );
};

const getHorizonFade = (height: number) => {
  const elevation = MathUtils.radToDeg(Math.asin(height));
  return MathUtils.smoothstep(elevation, 0, SUN_SET_DEGREES);
};

export const getSunIntensity = (sunHeight: number) =>
  SUN_ENERGY * getHorizonFade(sunHeight);

export const getGoldenHourSaturation = (sunHeight: number) => {
  const elevation = MathUtils.radToDeg(Math.asin(sunHeight));
  const duskRise = MathUtils.smoothstep(elevation, -12, -6);
  const dayFade = 1 - MathUtils.smoothstep(elevation, 6, 15);
  return 1 + GOLDEN_HOUR_SATURATION * duskRise * dayFade;
};

export const getMoonIntensity = (moonHeight: number) =>
  MOON_ENERGY * getHorizonFade(moonHeight);

export const getGroundIrradiance = (
  { sunColor, skyColor, cloudSunlight }: LightingState,
  sunIntensity: number,
  sunHeight: number,
  result: Color,
) => {
  const sunOnGround = sunIntensity * Math.max(sunHeight, 0) * cloudSunlight;
  return result.copy(sunColor).multiplyScalar(sunOnGround).add(skyColor);
};

export const getGroundBounce = (groundIrradiance: Color, result: Color) =>
  result.copy(groundIrradiance).multiply(GROUND_ALBEDO);

export const getExposureStops = (groundIrradiance: Color) => {
  const luminance = Math.max(getLuminance(groundIrradiance), 1e-6);
  const relativeDarkness = DAYLIGHT_IRRADIANCE / luminance;
  const adaptedExposure =
    DAYLIGHT_EXPOSURE * relativeDarkness ** EXPOSURE_ADAPTATION;
  const exposure = Math.min(adaptedExposure, MAX_EXPOSURE);
  return Math.log2(exposure);
};
