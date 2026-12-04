import { Color, MathUtils, Vector3 } from "three";
import { computeSolarDirections } from "./SolarOrbit";

const NIGHT_SKY = new Color(0.019, 0.029, 0.058);
const TWILIGHT_SKY = new Color(0.27, 0.19, 0.27);
const DAY_SKY = new Color(0.39, 0.51, 0.75);
const NIGHT_GROUND = new Color(0.011, 0.013, 0.018);
const TWILIGHT_GROUND = new Color(0.19, 0.12, 0.092);
const DAY_GROUND = new Color(0.29, 0.25, 0.18);
const NIGHT_FOG = new Color(0.009, 0.016, 0.034);
const TWILIGHT_FOG = new Color(0.42, 0.265, 0.2);
const DAY_FOG = new Color(0.44, 0.57, 0.72);
const MAX_SUN_INTENSITY = 1.4;
const EXPOSURE_REFERENCE_HOUR = 6 + 10 / 60;

export const createLightingState = () => ({
  sunColor: new Color(),
  sunIntensity: 0,
  skyColor: new Color(),
  groundColor: new Color(),
  ambientIntensity: 0.65,
  fogColor: new Color(),
});

export type LightingState = ReturnType<typeof createLightingState>;

export const sampleLighting = (sunHeight: number, state: LightingState) => {
  const elevation = Math.asin(MathUtils.clamp(sunHeight, -1, 1));
  const elevationDegrees = MathUtils.radToDeg(elevation);
  const sunVisibility = MathUtils.smoothstep(elevationDegrees, 0, 3.5);
  const twilight = MathUtils.smoothstep(elevationDegrees, -16, -1);
  const daylight = MathUtils.smoothstep(elevationDegrees, 3, 25);

  // kasten-young optical air mass keeps the path finite at the horizon
  const airMass =
    1 /
    (Math.max(0, sunHeight) +
      0.50572 * Math.pow(6.07995 + Math.max(0, elevationDegrees), -1.6364));
  state.sunColor.setRGB(
    Math.exp(-0.025 * airMass),
    Math.exp(-0.085 * airMass),
    Math.exp(-0.19 * airMass),
  );
  state.sunIntensity = MAX_SUN_INTENSITY * sunVisibility;
  state.skyColor
    .copy(NIGHT_SKY)
    .lerp(TWILIGHT_SKY, twilight)
    .lerp(DAY_SKY, daylight);
  state.groundColor
    .copy(NIGHT_GROUND)
    .lerp(TWILIGHT_GROUND, twilight)
    .lerp(DAY_GROUND, daylight);
  state.fogColor
    .copy(NIGHT_FOG)
    .lerp(TWILIGHT_FOG, twilight)
    .lerp(DAY_FOG, daylight);
};

const getLuminance = ({ r, g, b }: Color) =>
  r * 0.2126 + g * 0.7152 + b * 0.0722;

const getLightingBrightness = ({
  skyColor,
  groundColor,
  ambientIntensity,
  sunColor,
  sunIntensity,
}: LightingState) => {
  const ambient =
    getLuminance(skyColor) * 0.75 + getLuminance(groundColor) * 0.25;
  const direct = getLuminance(sunColor) * sunIntensity;
  return ambient * ambientIntensity + direct * 0.25;
};

const getExposureReferenceBrightness = () => {
  const sunDirection = new Vector3();
  computeSolarDirections(EXPOSURE_REFERENCE_HOUR, sunDirection, new Vector3());
  const state = createLightingState();
  sampleLighting(sunDirection.y, state);
  return getLightingBrightness(state);
};

const EXPOSURE_REFERENCE_BRIGHTNESS = getExposureReferenceBrightness();

export const getExposureStops = (state: LightingState) => {
  const relativeBrightness =
    getLightingBrightness(state) / EXPOSURE_REFERENCE_BRIGHTNESS;
  const exposure = MathUtils.clamp(2 / Math.sqrt(relativeBrightness), 0.75, 3);
  return Math.log2(exposure);
};
