import { MathUtils } from "three";
import type { WeatherInputs } from "./weatherDerivation";

const PRESSURE_MEAN_IN_HECTOPASCALS = 1013;
const PRESSURE_SWING_IN_HECTOPASCALS = 14;
const PRESSURE_SECONDS = 1200;
const TEMPERATURE_MEAN_IN_CELSIUS = 12;
const TEMPERATURE_SWING_IN_CELSIUS = 10;
const TEMPERATURE_SECONDS = 3600;
const DRY_SPREAD_IN_CELSIUS = 7;
const SPREAD_PER_HECTOPASCAL = 0.3;
const SPREAD_SWING_IN_CELSIUS = 3;
const SPREAD_SECONDS = 900;
const INSTABILITY_SWING = 0.25;
const INSTABILITY_SECONDS = 600;
const CALM_WIND_IN_METERS_PER_SECOND = 2;
const WIND_PER_HECTOPASCAL = 0.35;
const WIND_SWING_IN_METERS_PER_SECOND = 2;
const WIND_SECONDS = 300;
const DIRECTION_SWING_IN_RADIANS = 0.8;
const DIRECTION_SECONDS = 1800;
const NOISE_SHARE = 0.25;
const UNIT_VARIANCE_SCALE = Math.sqrt(1 + 1 / NOISE_SHARE);
const INPUT_FOLLOW_SECONDS = 60;

type Drift = { noise: number; value: number };

export type WeatherDriver = ReturnType<typeof createWeatherDriver>;

export const createWeatherDriver = () => ({
  pressure: createDrift(),
  temperature: createDrift(),
  spread: createDrift(),
  instability: createDrift(),
  wind: createDrift(),
  direction: createDrift(),
});

const createDrift = (): Drift => ({ noise: 0, value: 0 });

export const driveWeather = (
  driver: WeatherDriver,
  inputs: WeatherInputs,
  delta: number,
  canTurnWind: boolean,
) => {
  const pressureDrift = wander(driver.pressure, delta, PRESSURE_SECONDS);
  const temperatureDrift = wander(
    driver.temperature,
    delta,
    TEMPERATURE_SECONDS,
  );
  const spreadDrift = wander(driver.spread, delta, SPREAD_SECONDS);
  const instabilityDrift = wander(
    driver.instability,
    delta,
    INSTABILITY_SECONDS,
  );
  const windDrift = wander(driver.wind, delta, WIND_SECONDS);
  const directionDrift = wander(driver.direction, delta, DIRECTION_SECONDS);

  const pressureAnomaly = pressureDrift * PRESSURE_SWING_IN_HECTOPASCALS;
  const temperature =
    TEMPERATURE_MEAN_IN_CELSIUS +
    temperatureDrift * TEMPERATURE_SWING_IN_CELSIUS;
  // lows pull in moist air, highs bring dry sinking air
  const spread = Math.max(
    DRY_SPREAD_IN_CELSIUS +
      pressureAnomaly * SPREAD_PER_HECTOPASCAL +
      spreadDrift * SPREAD_SWING_IN_CELSIUS,
    0,
  );
  const warmth = MathUtils.smoothstep(temperature, 8, 24);
  const lowPressure = MathUtils.smoothstep(-pressureAnomaly, 0, 15);
  const instability = MathUtils.clamp(
    warmth * (0.3 + 0.7 * lowPressure) + instabilityDrift * INSTABILITY_SWING,
    0,
    1,
  );
  // tighter pressure gradients around lows and highs blow harder
  const windSpeed = Math.max(
    CALM_WIND_IN_METERS_PER_SECOND +
      Math.abs(pressureAnomaly) * WIND_PER_HECTOPASCAL +
      windDrift * WIND_SWING_IN_METERS_PER_SECOND,
    0,
  );

  // inputs ease toward the drift, so turning it on or moving a slider never jumps the weather
  const follow = 1 - Math.exp(-delta / INPUT_FOLLOW_SECONDS);
  inputs.pressureInHectopascals = MathUtils.lerp(
    inputs.pressureInHectopascals,
    PRESSURE_MEAN_IN_HECTOPASCALS + pressureAnomaly,
    follow,
  );
  inputs.meanTemperatureInCelsius = MathUtils.lerp(
    inputs.meanTemperatureInCelsius,
    temperature,
    follow,
  );
  inputs.dewPointInCelsius = MathUtils.lerp(
    inputs.dewPointInCelsius,
    temperature - spread,
    follow,
  );
  inputs.instability = MathUtils.lerp(inputs.instability, instability, follow);
  inputs.windSpeedInMetersPerSecond = MathUtils.lerp(
    inputs.windSpeedInMetersPerSecond,
    windSpeed,
    follow,
  );
  if (!canTurnWind) return;
  const turn =
    (delta / DIRECTION_SECONDS) * directionDrift * DIRECTION_SWING_IN_RADIANS;
  const turned = inputs.windDirectionInRadians + turn + Math.PI;
  inputs.windDirectionInRadians =
    MathUtils.euclideanModulo(turned, Math.PI * 2) - Math.PI;
};

// raw noise kicks every frame, so the drift follows a smoothed copy of it
const wander = (drift: Drift, delta: number, seconds: number) => {
  const noiseDecay = Math.exp(-delta / (seconds * NOISE_SHARE));
  const kick = Math.sqrt(1 - noiseDecay * noiseDecay) * getGaussian();
  drift.noise = drift.noise * noiseDecay + kick;
  const follow = 1 - Math.exp(-delta / seconds);
  drift.value += (drift.noise - drift.value) * follow;
  return drift.value * UNIT_VARIANCE_SCALE;
};

const getGaussian = () => {
  const u = 1 - Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * v);
};
