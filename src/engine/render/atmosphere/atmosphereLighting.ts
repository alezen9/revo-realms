import { Color, MathUtils, Vector3 } from "three";
import { SUN_ENERGY } from "./luts/atmosphereMedium";

const GROUND_ALBEDO = new Color(0.22, 0.2, 0.15);
export const MOON_ENERGY = 0.065;
export const MOON_FADE_START = -0.035;
export const MOON_FADE_END = -0.15;
const DAYLIGHT_IRRADIANCE = 6;
const DAYLIGHT_EXPOSURE = 0.23;
const EXPOSURE_ADAPTATION = 0.455;
const NIGHT_EXPOSURE_STOPS = 1.15;

const SKY_SAMPLE_RINGS = 16;
const SKY_SAMPLES_PER_RING = 4;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
export const SKY_SAMPLE_OFFSET = 3;
export const SKY_SAMPLE_COUNT = SKY_SAMPLE_RINGS * SKY_SAMPLES_PER_RING;

// cosine convolution and basis normalization are folded into the projection weights
const skySamples = Array.from({ length: SKY_SAMPLE_COUNT }, (_, i) => {
  const ring = Math.floor(i / SKY_SAMPLES_PER_RING);
  const lower = (ring / SKY_SAMPLE_RINGS) ** 2;
  const upper = ((ring + 1) / SKY_SAMPLE_RINGS) ** 2;
  const y = (lower + upper) * 0.5;
  const radius = Math.sqrt(1 - y * y);
  const azimuth =
    ring * GOLDEN_ANGLE +
    (i % SKY_SAMPLES_PER_RING) * ((2 * Math.PI) / SKY_SAMPLES_PER_RING);
  const x = Math.cos(azimuth) * radius;
  const z = Math.sin(azimuth) * radius;
  const solidAngle = (upper - lower) * ((2 * Math.PI) / SKY_SAMPLES_PER_RING);
  const irradianceWeights = [
    0.25,
    0.5 * x,
    0.5 * y,
    0.5 * z,
    (15 / 16) * x * y,
    (15 / 16) * y * z,
    (15 / 16) * x * z,
    (15 / 64) * (x * x - z * z),
    (5 / 64) * (3 * y * y - 1),
  ].map((weight) => weight * solidAngle);
  return { direction: new Vector3(x, y, z), irradianceWeights };
});

export const skySampleDirections = skySamples.map(({ direction }) => direction);

const getLuminance = ({ r, g, b }: Color) =>
  r * 0.2126 + g * 0.7152 + b * 0.0722;

export const createLightingState = () => ({
  sunColor: new Color(),
  skyIrradiance: Array.from({ length: 9 }, () => new Color(0, 0, 0)),
  fogColor: new Color(),
  cloudSunlight: 1,
});

export type LightingState = ReturnType<typeof createLightingState>;

export const readSkyCapture = (
  pixels: ArrayLike<number>,
  state: LightingState,
) => {
  state.sunColor.fromArray(pixels, 0);
  state.fogColor.fromArray(pixels, 4);
  state.cloudSunlight = pixels[8];

  const { skyIrradiance } = state;
  for (const coefficient of skyIrradiance) coefficient.setRGB(0, 0, 0);

  for (let i = 0; i < SKY_SAMPLE_COUNT; i++) {
    const { irradianceWeights } = skySamples[i];
    const offset = (SKY_SAMPLE_OFFSET + i) * 4;
    const r = pixels[offset];
    const g = pixels[offset + 1];
    const b = pixels[offset + 2];

    for (let j = 0; j < skyIrradiance.length; j++) {
      const coefficient = skyIrradiance[j];
      const weight = irradianceWeights[j];
      coefficient.r += r * weight;
      coefficient.g += g * weight;
      coefficient.b += b * weight;
    }
  }
};

export const blendLighting = (
  current: LightingState,
  target: LightingState,
  blend: number,
) => {
  current.sunColor.lerp(target.sunColor, blend);
  for (let i = 0; i < current.skyIrradiance.length; i++) {
    current.skyIrradiance[i].lerp(target.skyIrradiance[i], blend);
  }
  current.fogColor.lerp(target.fogColor, blend);
  current.cloudSunlight = MathUtils.lerp(
    current.cloudSunlight,
    target.cloudSunlight,
    blend,
  );
};

export const getSunIntensity = (sunHeight: number) =>
  SUN_ENERGY * MathUtils.smoothstep(sunHeight, 0, 0.006);

export const getMoonIntensity = (solarHeight: number) =>
  MOON_ENERGY *
  (1 - MathUtils.smoothstep(solarHeight, MOON_FADE_END, MOON_FADE_START));

export const getUpwardIrradiance = (coefficients: Color[], result: Color) => {
  const [constant, , vertical, , , , , , verticalSquared] = coefficients;
  return result.setRGB(
    Math.max(0, constant.r + vertical.r + 2 * verticalSquared.r),
    Math.max(0, constant.g + vertical.g + 2 * verticalSquared.g),
    Math.max(0, constant.b + vertical.b + 2 * verticalSquared.b),
  );
};

export const getGroundBounce = (groundIrradiance: Color, result: Color) =>
  result.copy(groundIrradiance).multiply(GROUND_ALBEDO);

export const getExposureStops = (
  groundIrradiance: Color,
  solarHeight: number,
) => {
  const luminance = Math.max(getLuminance(groundIrradiance), 1e-6);
  const relativeDarkness = DAYLIGHT_IRRADIANCE / luminance;
  const adaptedExposure =
    DAYLIGHT_EXPOSURE * relativeDarkness ** EXPOSURE_ADAPTATION;
  const exposure = MathUtils.clamp(adaptedExposure, 0.18, 2);
  const night = 1 - MathUtils.smoothstep(solarHeight, MOON_FADE_END, 0);
  return Math.log2(exposure) + night * NIGHT_EXPOSURE_STOPS;
};
