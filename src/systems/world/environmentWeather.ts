import { MathUtils } from "three";

export type WeatherState = {
  timeOfDayInHours: number;
  airTemperatureInCelsius: number;
  humidityRatio: number;
  cloudCoverRatio: number;
  precipitationRateInMillimetersPerHour: number;
  windSpeedInMetersPerSecond: number;
};

export type WeatherKey = keyof WeatherState;

export const WEATHER_LIMITS = {
  MIN_TEMPERATURE_IN_CELSIUS: -25,
  MAX_TEMPERATURE_IN_CELSIUS: 45,
  MAX_PRECIPITATION_RATE: 100,
  MAX_WIND_SPEED: 25,
};

const CLEAR_SKY_HUMIDITY = 0.35;
const OVERCAST_HUMIDITY = 0.85;
const PRECIPITATION_MIN_COVER = 0.9;
const STEADY_RATE_IN_MILLIMETERS_PER_HOUR = 20;
const ONSET_RATE_IN_MILLIMETERS_PER_HOUR = 0.5;

export const WEATHER_PRESETS = {
  "Golden hour": {
    timeOfDayInHours: 6.45,
    airTemperatureInCelsius: 22,
    humidityRatio: 0.53,
    cloudCoverRatio: 0.15,
    precipitationRateInMillimetersPerHour: 0,
    windSpeedInMetersPerSecond: 3,
  },
  Sunny: {
    timeOfDayInHours: 13,
    airTemperatureInCelsius: 27,
    humidityRatio: 0.4,
    cloudCoverRatio: 0.05,
    precipitationRateInMillimetersPerHour: 0,
    windSpeedInMetersPerSecond: 2.5,
  },
  Cloudy: {
    timeOfDayInHours: 12,
    airTemperatureInCelsius: 17,
    humidityRatio: 0.75,
    cloudCoverRatio: 0.75,
    precipitationRateInMillimetersPerHour: 0,
    windSpeedInMetersPerSecond: 3.5,
  },
  "Light rain": {
    timeOfDayInHours: 11,
    airTemperatureInCelsius: 14,
    humidityRatio: 0.9,
    cloudCoverRatio: 0.95,
    precipitationRateInMillimetersPerHour: 2,
    windSpeedInMetersPerSecond: 3,
  },
  Rain: {
    timeOfDayInHours: 14,
    airTemperatureInCelsius: 13,
    humidityRatio: 0.94,
    cloudCoverRatio: 0.98,
    precipitationRateInMillimetersPerHour: 8,
    windSpeedInMetersPerSecond: 3.5,
  },
  "Heavy rain": {
    timeOfDayInHours: 16,
    airTemperatureInCelsius: 17,
    humidityRatio: 0.97,
    cloudCoverRatio: 1,
    precipitationRateInMillimetersPerHour: 25,
    windSpeedInMetersPerSecond: 4.5,
  },
  Storm: {
    timeOfDayInHours: 17,
    airTemperatureInCelsius: 18,
    humidityRatio: 0.98,
    cloudCoverRatio: 1,
    precipitationRateInMillimetersPerHour: 45,
    windSpeedInMetersPerSecond: 12,
  },
  "Light snow": {
    timeOfDayInHours: 11,
    airTemperatureInCelsius: -2,
    humidityRatio: 0.9,
    cloudCoverRatio: 0.95,
    precipitationRateInMillimetersPerHour: 1,
    windSpeedInMetersPerSecond: 2,
  },
  Snow: {
    timeOfDayInHours: 13,
    airTemperatureInCelsius: -3,
    humidityRatio: 0.92,
    cloudCoverRatio: 0.98,
    precipitationRateInMillimetersPerHour: 4,
    windSpeedInMetersPerSecond: 3,
  },
  Blizzard: {
    timeOfDayInHours: 15,
    airTemperatureInCelsius: -9,
    humidityRatio: 0.9,
    cloudCoverRatio: 1,
    precipitationRateInMillimetersPerHour: 7,
    windSpeedInMetersPerSecond: 14,
  },
  Night: {
    timeOfDayInHours: 23,
    airTemperatureInCelsius: 15,
    humidityRatio: 0.7,
    cloudCoverRatio: 0.2,
    precipitationRateInMillimetersPerHour: 0,
    windSpeedInMetersPerSecond: 2,
  },
} satisfies Record<string, WeatherState>;

export type WeatherPresetName = keyof typeof WEATHER_PRESETS;

export const constrainWeather = (
  state: WeatherState,
  changedKey: WeatherKey,
) => {
  if (changedKey === "precipitationRateInMillimetersPerHour") {
    supportPrecipitation(state);
    return;
  }
  if (changedKey === "cloudCoverRatio") {
    supportCloudCover(state);
    capPrecipitation(state);
    return;
  }
  if (changedKey !== "humidityRatio") return;
  const coverCap = getCoverCap(state.humidityRatio);
  state.cloudCoverRatio = Math.min(state.cloudCoverRatio, coverCap);
  capPrecipitation(state);
};

export const supportPrecipitation = (state: WeatherState) => {
  const coverFloor = getCoverFloor(state.precipitationRateInMillimetersPerHour);
  state.cloudCoverRatio = Math.max(state.cloudCoverRatio, coverFloor);
  supportCloudCover(state);
};

export const computeSaturationVaporPressure = (temperatureInCelsius: number) =>
  0.61094 *
  Math.exp((17.625 * temperatureInCelsius) / (243.04 + temperatureInCelsius));

export const computeWetBulbTemperature = (
  temperatureInCelsius: number,
  humidity: number,
) => {
  const percent = MathUtils.clamp(humidity * 100, 5, 99);
  const temperature = temperatureInCelsius;
  const wetBulb =
    temperature * Math.atan(0.151977 * Math.sqrt(percent + 8.313659)) +
    Math.atan(temperature + percent) -
    Math.atan(percent - 1.676331) +
    0.00391838 * percent ** 1.5 * Math.atan(0.023101 * percent) -
    4.686035;
  return Math.min(wetBulb, temperature);
};

const supportCloudCover = (state: WeatherState) => {
  const humidityFloor = MathUtils.lerp(
    CLEAR_SKY_HUMIDITY,
    OVERCAST_HUMIDITY,
    state.cloudCoverRatio,
  );
  state.humidityRatio = Math.max(state.humidityRatio, humidityFloor);
};

const capPrecipitation = (state: WeatherState) => {
  const rateCap = getRateCap(state.cloudCoverRatio);
  state.precipitationRateInMillimetersPerHour = Math.min(
    state.precipitationRateInMillimetersPerHour,
    rateCap,
  );
};

const getCoverCap = (humidity: number) => {
  const cap = MathUtils.inverseLerp(
    CLEAR_SKY_HUMIDITY,
    OVERCAST_HUMIDITY,
    humidity,
  );
  return MathUtils.clamp(cap, 0, 1);
};

const getCoverFloor = (rate: number) => {
  if (rate < ONSET_RATE_IN_MILLIMETERS_PER_HOUR) {
    const onsetShare = rate / ONSET_RATE_IN_MILLIMETERS_PER_HOUR;
    return PRECIPITATION_MIN_COVER * onsetShare;
  }
  const steadyShare = Math.min(rate / STEADY_RATE_IN_MILLIMETERS_PER_HOUR, 1);
  const coverRise = (1 - PRECIPITATION_MIN_COVER) * Math.sqrt(steadyShare);
  return PRECIPITATION_MIN_COVER + coverRise;
};

const getRateCap = (cover: number) => {
  if (cover < PRECIPITATION_MIN_COVER) {
    const onsetShare = cover / PRECIPITATION_MIN_COVER;
    return ONSET_RATE_IN_MILLIMETERS_PER_HOUR * onsetShare;
  }
  if (cover >= 1) return WEATHER_LIMITS.MAX_PRECIPITATION_RATE;
  const coverShare = MathUtils.inverseLerp(PRECIPITATION_MIN_COVER, 1, cover);
  return STEADY_RATE_IN_MILLIMETERS_PER_HOUR * coverShare * coverShare;
};
