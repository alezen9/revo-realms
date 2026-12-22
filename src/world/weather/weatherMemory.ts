import { MathUtils } from "three";
import type { WeatherDerived, WeatherInputs } from "./weatherDerivation";

const SECONDS_PER_HOUR = 60;
const SURFACE_RESPONSE_SECONDS = 90;
const WATER_RESPONSE_SECONDS = 1800;
const SOIL_RESPONSE_SECONDS = 2400;
const SUN_SURFACE_GAIN_IN_CELSIUS = 8;
const CLEAR_NIGHT_SURFACE_LOSS_IN_CELSIUS = 4;
const SOAKING_RAIN_IN_MILLIMETERS = 2;
const SATURATING_RAIN_IN_MILLIMETERS = 25;
const DRYING_SECONDS = 240;
const DEW_SECONDS = 150;
const SNOW_METERS_PER_MILLIMETER_OF_WATER = 0.01;
const SNOW_SETTLING_SURFACE_IN_CELSIUS = 1;
const MELT_METERS_PER_CELSIUS_HOUR = 0.01;
const RAIN_MELT_METERS_PER_MILLIMETER = 0.002;
const FREEZE_SECONDS = 120;
const THAW_SECONDS = 90;
const FROST_SECONDS = 180;
const LAKE_FREEZE_SECONDS = 900;
const LAKE_THAW_SECONDS = 600;

export type WeatherMemory = ReturnType<typeof createWeatherMemory>;

export const createWeatherMemory = (
  derived: WeatherDerived,
  inputs: WeatherInputs,
) => ({
  surfaceTemperatureInCelsius: derived.airTemperatureInCelsius,
  waterTemperatureInCelsius: inputs.meanTemperatureInCelsius,
  wetness: 0,
  snowDepthInMeters: 0,
  groundIce: 0,
  frost: 0,
  lakeIce: 0,
  soilMoisture: derived.relativeHumidity,
});

export const rememberWeather = (
  memory: WeatherMemory,
  derived: WeatherDerived,
  inputs: WeatherInputs,
  delta: number,
) => {
  const {
    sunHeight,
    airTemperatureInCelsius: airTemperature,
    relativeHumidity,
    cloudCover,
    precipitationRateInMillimetersPerHour: precipitationRate,
    snowShare,
  } = derived;
  const { meanTemperatureInCelsius, dewPointInCelsius } = inputs;
  const windSpeed = inputs.windSpeedInMetersPerSecond;

  const clearSky = 1 - cloudCover;
  const daylight = Math.max(sunHeight, 0);
  const night = 1 - MathUtils.smoothstep(sunHeight, -0.1, 0.05);
  const calm = 1 - MathUtils.smoothstep(windSpeed, 2, 8);
  const sunGain = SUN_SURFACE_GAIN_IN_CELSIUS * daylight * clearSky;
  const nightLoss =
    CLEAR_NIGHT_SURFACE_LOSS_IN_CELSIUS * night * clearSky * calm;
  const surfaceTarget = airTemperature + sunGain - nightLoss;
  const surfaceTemperature = approach(
    memory.surfaceTemperatureInCelsius,
    surfaceTarget,
    delta / SURFACE_RESPONSE_SECONDS,
  );
  const waterTemperature = approach(
    memory.waterTemperatureInCelsius,
    meanTemperatureInCelsius,
    delta / WATER_RESPONSE_SECONDS,
  );

  const hours = delta / SECONDS_PER_HOUR;
  const rainMillimeters = precipitationRate * (1 - snowShare) * hours;
  const snowMillimeters = precipitationRate * snowShare * hours;
  const isFrozen = surfaceTemperature <= 0;
  const warmth = Math.max(surfaceTemperature, 0);
  const isAtDewPoint = surfaceTemperature <= dewPointInCelsius;

  const soaking = rainMillimeters / SOAKING_RAIN_IN_MILLIMETERS;
  const dewing = isAtDewPoint && !isFrozen ? delta / DEW_SECONDS : 0;
  const dryingPower =
    (0.2 + daylight + windSpeed / 10) * (1 - relativeHumidity);
  const drying = (dryingPower * delta) / DRYING_SECONDS;
  const freezing = isFrozen ? (memory.wetness * delta) / FREEZE_SECONDS : 0;
  const wetness = memory.wetness + soaking + dewing - drying - freezing;

  const freezingRain = isFrozen ? soaking : 0;
  const thawing = (warmth * delta) / THAW_SECONDS;
  const groundIce = memory.groundIce + freezing + freezingRain - thawing;

  const isSnowSettling = surfaceTemperature <= SNOW_SETTLING_SURFACE_IN_CELSIUS;
  const settledSnow = isSnowSettling
    ? snowMillimeters * SNOW_METERS_PER_MILLIMETER_OF_WATER
    : 0;
  const melt =
    warmth * MELT_METERS_PER_CELSIUS_HOUR * hours +
    rainMillimeters * RAIN_MELT_METERS_PER_MILLIMETER;
  const snowDepth = memory.snowDepthInMeters + settledSnow - melt;

  const isFrosting = isFrozen && isAtDewPoint;
  const frostChange = isFrosting ? 1 : -(warmth + daylight * 4);
  const frost = memory.frost + (frostChange * delta) / FROST_SECONDS;

  const lakeFreezing = waterTemperature < 0;
  const lakeChange = lakeFreezing
    ? delta / LAKE_FREEZE_SECONDS
    : -(waterTemperature * delta) / LAKE_THAW_SECONDS;
  const lakeIce = memory.lakeIce + lakeChange;

  const soilRain = rainMillimeters / SATURATING_RAIN_IN_MILLIMETERS;
  const soilMoisture = approach(
    memory.soilMoisture + soilRain,
    relativeHumidity,
    delta / SOIL_RESPONSE_SECONDS,
  );

  memory.surfaceTemperatureInCelsius = surfaceTemperature;
  memory.waterTemperatureInCelsius = waterTemperature;
  memory.wetness = MathUtils.clamp(wetness, 0, 1);
  memory.groundIce = MathUtils.clamp(groundIce, 0, 1);
  memory.snowDepthInMeters = Math.max(snowDepth, 0);
  memory.frost = MathUtils.clamp(frost, 0, 1);
  memory.lakeIce = MathUtils.clamp(lakeIce, 0, 1);
  memory.soilMoisture = MathUtils.clamp(soilMoisture, 0, 1);
};

const approach = (value: number, target: number, rate: number) =>
  target + (value - target) * Math.exp(-rate);
