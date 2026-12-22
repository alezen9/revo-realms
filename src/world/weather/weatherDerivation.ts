import { MathUtils } from "three";
import { getSunHeight } from "../../engine/environment/solarOrbit";

const SUNRISE_HOUR = 6;
const WARMEST_HOUR = 15;
const CLEAR_SKY_HALF_SWING_IN_CELSIUS = 7.3;
const CLOUD_SWING_DAMPING = 0.6;
const METERS_PER_CELSIUS_OF_SPREAD = 125;
const STANDARD_PRESSURE_IN_HECTOPASCALS = 1013;
const LIFT_PRESSURE_RANGE_IN_HECTOPASCALS = 60;
const MIST_CALM_WIND_IN_METERS_PER_SECOND = 3.5;
const MIST_WINDY_IN_METERS_PER_SECOND = 7;
const LAYERED_RAIN_IN_MILLIMETERS_PER_HOUR = 6;
const CONVECTIVE_RAIN_IN_MILLIMETERS_PER_HOUR = 40;
const LIGHTNING_STRIKES_PER_MINUTE = 12;

export type WeatherInputs = {
  meanTemperatureInCelsius: number;
  dewPointInCelsius: number;
  pressureInHectopascals: number;
  instability: number;
  windSpeedInMetersPerSecond: number;
  windDirectionInRadians: number;
};

export type WeatherDerived = ReturnType<typeof createWeatherDerived>;

export const createWeatherDerived = () => ({
  sunHeight: 0,
  airTemperatureInCelsius: 0,
  relativeHumidity: 0,
  wetBulbTemperatureInCelsius: 0,
  cloudBaseHeightInMeters: 0,
  lift: 0,
  convection: 0,
  layeredCloudCover: 0,
  convectiveCloudCover: 0,
  cloudCover: 0,
  precipitationRateInMillimetersPerHour: 0,
  snowShare: 0,
  hailShare: 0,
  lightningStrikesPerMinute: 0,
  gustiness: 0,
  mist: 0,
  humidHaze: 0,
  precipitationHaze: 0,
  rainbow: 0,
});

export const deriveWeather = (
  derived: WeatherDerived,
  inputs: WeatherInputs,
  hour: number,
) => {
  const {
    meanTemperatureInCelsius: meanTemperature,
    dewPointInCelsius,
    pressureInHectopascals,
    instability,
    windSpeedInMetersPerSecond: windSpeed,
  } = inputs;
  const dewPoint = Math.min(dewPointInCelsius, meanTemperature);

  // clouds read the air mass, not the ground air, so they don't come and go with the day
  const airMassHumidity = getRelativeHumidity(meanTemperature, dewPoint);
  const pressureDrop =
    STANDARD_PRESSURE_IN_HECTOPASCALS - pressureInHectopascals;
  const lift = pressureDrop / LIFT_PRESSURE_RANGE_IN_HECTOPASCALS;
  const condensation = airMassHumidity + lift;
  const layeredCloudCover = MathUtils.smoothstep(condensation, 0.43, 0.98);
  const daytimeHeating = MathUtils.smoothstep(getDiurnalShape(hour), -0.2, 1);
  const moistureForStorms = MathUtils.smoothstep(airMassHumidity, 0.35, 0.8);
  const convection =
    instability * moistureForStorms * (0.3 + 0.7 * daytimeHeating);
  const convectiveCloudCover = MathUtils.smoothstep(convection, 0.05, 0.6);
  const cloudCover =
    1 - (1 - layeredCloudCover) * (1 - convectiveCloudCover * 0.85);

  const cloudDamping = 1 - cloudCover * CLOUD_SWING_DAMPING;
  const windDamping = 1 - MathUtils.smoothstep(windSpeed, 3, 15) * 0.5;
  const halfSwing =
    CLEAR_SKY_HALF_SWING_IN_CELSIUS * cloudDamping * windDamping;
  const airTemperature = meanTemperature + halfSwing * getDiurnalShape(hour);
  const groundDewPoint = Math.min(dewPoint, airTemperature);
  const relativeHumidity = getRelativeHumidity(airTemperature, groundDewPoint);
  const spread = airTemperature - groundDewPoint;

  const layeredRain = MathUtils.smoothstep(condensation, 0.9, 1.25);
  const convectiveRain = MathUtils.smoothstep(convection, 0.3, 0.9);
  const precipitationRate =
    layeredRain * LAYERED_RAIN_IN_MILLIMETERS_PER_HOUR +
    convectiveRain * CONVECTIVE_RAIN_IN_MILLIMETERS_PER_HOUR;
  const wetBulb = getWetBulbTemperature(airTemperature, relativeHumidity);

  const calm =
    1 -
    MathUtils.smoothstep(
      windSpeed,
      MIST_CALM_WIND_IN_METERS_PER_SECOND,
      MIST_WINDY_IN_METERS_PER_SECOND,
    );
  const saturation = 1 - MathUtils.smoothstep(spread, 1, 3);
  const humidHaze = MathUtils.clamp((relativeHumidity - 0.9) / 0.1, 0, 1) ** 2;

  derived.sunHeight = getSunHeight(hour);
  derived.airTemperatureInCelsius = airTemperature;
  derived.relativeHumidity = relativeHumidity;
  derived.wetBulbTemperatureInCelsius = wetBulb;
  derived.cloudBaseHeightInMeters = spread * METERS_PER_CELSIUS_OF_SPREAD;
  derived.lift = lift;
  derived.convection = convection;
  derived.layeredCloudCover = layeredCloudCover;
  derived.convectiveCloudCover = convectiveCloudCover;
  derived.cloudCover = cloudCover;
  derived.precipitationRateInMillimetersPerHour = precipitationRate;
  derived.snowShare = 1 - MathUtils.smoothstep(wetBulb, -0.5, 1.5);
  derived.hailShare = MathUtils.smoothstep(convection, 0.75, 1);
  derived.lightningStrikesPerMinute =
    convectiveRain * convection * LIGHTNING_STRIKES_PER_MINUTE;
  derived.gustiness = Math.min(windSpeed / 15 + convection * 0.6, 1);
  derived.mist = saturation * calm;
  derived.humidHaze = humidHaze;
  const rainHaze = MathUtils.smoothstep(precipitationRate, 2, 30) * 0.8;
  const snowHaze = MathUtils.smoothstep(precipitationRate, 0.3, 4) * 0.9;
  derived.precipitationHaze = MathUtils.lerp(
    rainHaze,
    snowHaze,
    derived.snowShare,
  );
  // a bow needs falling rain with sun shining through the gaps between showers
  const rainRate = precipitationRate * (1 - derived.snowShare);
  const isRaining = MathUtils.smoothstep(rainRate, 0.5, 4);
  const sunGaps = 1 - MathUtils.smoothstep(layeredCloudCover, 0.4, 0.8);
  derived.rainbow = isRaining * sunGaps;
};

const getDiurnalShape = (hour: number) => {
  const isWarming = hour >= SUNRISE_HOUR && hour <= WARMEST_HOUR;
  if (isWarming) {
    const warming = (hour - SUNRISE_HOUR) / (WARMEST_HOUR - SUNRISE_HOUR);
    return -Math.cos(Math.PI * warming);
  }
  const coolingHours = 24 - (WARMEST_HOUR - SUNRISE_HOUR);
  const cooling = ((hour - WARMEST_HOUR + 24) % 24) / coolingHours;
  return Math.cos(Math.PI * cooling);
};

// magnus
const getRelativeHumidity = (temperature: number, dewPoint: number) => {
  const vapor = getSaturationVaporPressure(dewPoint);
  return Math.min(vapor / getSaturationVaporPressure(temperature), 1);
};

const getSaturationVaporPressure = (temperature: number) =>
  0.61094 * Math.exp((17.625 * temperature) / (243.04 + temperature));

// stull 2011
const getWetBulbTemperature = (temperature: number, humidity: number) => {
  const percent = MathUtils.clamp(humidity * 100, 5, 99);
  const wetBulb =
    temperature * Math.atan(0.151977 * Math.sqrt(percent + 8.313659)) +
    Math.atan(temperature + percent) -
    Math.atan(percent - 1.676331) +
    0.00391838 * percent ** 1.5 * Math.atan(0.023101 * percent) -
    4.686035;
  return Math.min(wetBulb, temperature);
};
