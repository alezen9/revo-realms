import { MathUtils, Vector2, Vector3 } from "three";
import { uniform } from "three/tsl";
import type { State } from "../../Game";
import type {
  DebugBinding,
  DebugFolder,
  DebugPanel,
} from "../debug/DebugPanel";
import type { EventBus } from "../events/EventBus";
import {
  computeSaturationVaporPressure,
  computeWetBulbTemperature,
  constrainWeather,
  supportPrecipitation,
  WEATHER_LIMITS,
  WEATHER_PRESETS,
  type WeatherKey,
  type WeatherPresetName,
  type WeatherState,
} from "./environmentWeather";
import type { Wind } from "./Wind";

const SNOW_WET_BULB_IN_CELSIUS = 0.5;
const LATITUDE_IN_DEGREES = 41;
const NORTH_OFFSET_IN_DEGREES = 27;
const BOOST_WIND_SPEED_IN_METERS_PER_SECOND = 6;
const WIND_FIELD_SIZE_IN_METERS = 96;
const WIND_VARIATION_RATIO = 0.1;
const CLOUD_HEIGHT_IN_METERS = 300;
const PRESET_TRANSITION_SECONDS = 6;
const PRECIPITATION_TWEEN_SHARE = 0.6;
const SUN_DIMMING_START_COVER = 0.85;
const SUN_HIDDEN_COVER = 0.97;
const FILM_WATER_IN_MILLIMETERS = 0.1;
const FULL_PUDDLE_WATER_IN_MILLIMETERS = 0.8;
const DRAINAGE_IN_MILLIMETERS_PER_HOUR = 1;
const EVAPORATION_PER_KILOPASCAL_IN_MILLIMETERS_PER_HOUR = 1;
const WIND_EVAPORATION_PER_METER_PER_SECOND = 0.1;
const SUN_EVAPORATION_IN_MILLIMETERS_PER_HOUR = 0.6;
// the world clock runs faster than real weather so puddles form within minutes
const GROUND_WATER_TIME_SCALE = 4;
const FULL_SNOW_COVER_IN_MILLIMETERS = 1;
const MAX_SNOW_IN_MILLIMETERS = 6;
const MELT_PER_DEGREE_IN_MILLIMETERS_PER_HOUR = 0.5;
const SUN_MELT_IN_MILLIMETERS_PER_HOUR = 0.8;
const RAIN_MELT_SHARE = 0.2;
const SUN_MELT_START_IN_CELSIUS = -3;
const SUN_MELT_FULL_IN_CELSIUS = 1;
const SECONDS_PER_HOUR = 3600;
const PANEL_REFRESH_SECONDS = 0.25;
const WEATHER_KEYS: WeatherKey[] = [
  "timeOfDayInHours",
  "airTemperatureInCelsius",
  "humidityRatio",
  "cloudCoverRatio",
  "precipitationRateInMillimetersPerHour",
  "windSpeedInMetersPerSecond",
];

export const CLOUD_DRIFT_DIRECTION = new Vector2(1, 0.35).normalize();

export type PrecipitationKind = "none" | "rain" | "snow";

type WeatherTween = {
  from: WeatherState;
  to: WeatherState;
  elapsedSeconds: number;
};

const parameters: WeatherState = { ...WEATHER_PRESETS["Golden hour"] };
const dayCycle = { isRunning: false, dayLengthInMinutes: 24 };

export class Environment {
  uWindVelocity = uniform(new Vector2());
  uAmbientWindVelocity = uniform(new Vector2());
  uWindTravel = uniform(new Vector2());
  uWindFieldSize = uniform(WIND_FIELD_SIZE_IN_METERS);
  uWindVariation = uniform(WIND_VARIATION_RATIO);
  uCloudTravel = uniform(new Vector2());
  uCloudHeight = uniform(CLOUD_HEIGHT_IN_METERS);
  uRainRate = uniform(0);
  uSunThroughClouds = uniform(1);
  uNightShare = uniform(0);
  uWetness = uniform(0);
  uPuddleLevel = uniform(0);
  uSnowCover = uniform(0);

  wetBulbTemperatureInCelsius = 0;
  sunDirection = new Vector3();
  cloudCover = 0;
  sunThroughClouds = 1;
  hazeGrowth = 1;
  groundWater = { filmMillimeters: 0, puddleMillimeters: 0 };
  snowpack = { millimeters: 0 };
  precipitationRate = 0;
  precipitationKind: PrecipitationKind = "none";

  private wind: Wind;
  private tween: WeatherTween | null = null;
  private presetSelection = { preset: "Golden hour" };
  private weatherBindings: DebugBinding<number>[] = [];
  private isSyncingPanel = false;
  private groundWaterBindings: DebugBinding<number>[] = [];
  private panelRefreshSeconds = 0;
  private clockRefreshSeconds = 0;

  constructor(eventBus: EventBus, wind: Wind, debugPanel: DebugPanel) {
    this.wind = wind;
    this.deriveAir();
    this.derivePrecipitation();
    this.deriveSun();
    eventBus.on("engine-render-update", this.onEngineUpdate);
    this.debugEnvironment(debugPanel);
  }

  applyPreset(name: WeatherPresetName) {
    this.tween = {
      from: { ...parameters },
      to: WEATHER_PRESETS[name],
      elapsedSeconds: 0,
    };
  }

  private onEngineUpdate = ({ delta }: State) => {
    this.advanceTween(delta);
    this.advanceClock(delta);
    const { uDirection, uIntensityDirectional } = this.wind;
    const boostSpeed =
      uIntensityDirectional.value * BOOST_WIND_SPEED_IN_METERS_PER_SECOND;
    const ambientSpeed = parameters.windSpeedInMetersPerSecond;
    const speed = ambientSpeed + boostSpeed;
    this.uWindVelocity.value.copy(uDirection.value).multiplyScalar(speed);
    this.uAmbientWindVelocity.value
      .copy(uDirection.value)
      .multiplyScalar(ambientSpeed);
    this.uWindTravel.value.addScaledVector(this.uWindVelocity.value, delta);

    this.deriveAir();
    this.derivePrecipitation();
    this.deriveSun();
    this.deriveClouds(delta);
    this.deriveGroundWater(delta);
  };

  private advanceTween(delta: number) {
    const { tween } = this;
    if (!tween) return;
    tween.elapsedSeconds += delta;
    const progress = Math.min(
      tween.elapsedSeconds / PRESET_TRANSITION_SECONDS,
      1,
    );
    const eased = easeOut(progress);
    const { from, to } = tween;
    for (const key of WEATHER_KEYS) {
      parameters[key] = MathUtils.lerp(from[key], to[key], eased);
    }
    // rain stops before the clouds clear and starts after they build
    const rateKey = "precipitationRateInMillimetersPerHour";
    const isRainStarting = to[rateKey] > from[rateKey];
    const rateStart = isRainStarting ? 1 - PRECIPITATION_TWEEN_SHARE : 0;
    const rateProgress = MathUtils.clamp(
      (progress - rateStart) / PRECIPITATION_TWEEN_SHARE,
      0,
      1,
    );
    const rateEased = easeOut(rateProgress);
    parameters[rateKey] = MathUtils.lerp(from[rateKey], to[rateKey], rateEased);
    const hourChange = getShortestHourChange(
      from.timeOfDayInHours,
      to.timeOfDayInHours,
    );
    const hour = from.timeOfDayInHours + hourChange * eased;
    parameters.timeOfDayInHours = MathUtils.euclideanModulo(hour, 24);
    supportPrecipitation(parameters);
    if (progress === 1) this.tween = null;
    this.syncPanel();
  }

  private advanceClock(delta: number) {
    if (!dayCycle.isRunning || this.tween) return;
    const hoursPerSecond = 24 / (dayCycle.dayLengthInMinutes * 60);
    const hour = parameters.timeOfDayInHours + delta * hoursPerSecond;
    parameters.timeOfDayInHours = MathUtils.euclideanModulo(hour, 24);
    this.clockRefreshSeconds += delta;
    if (this.clockRefreshSeconds < PANEL_REFRESH_SECONDS) return;
    this.clockRefreshSeconds = 0;
    this.syncPanel();
  }

  private onParameterChange(key: WeatherKey) {
    if (this.isSyncingPanel) return;
    this.tween = null;
    constrainWeather(parameters, key);
    this.syncPanel();
  }

  private syncPanel() {
    this.isSyncingPanel = true;
    for (const binding of this.weatherBindings) binding.refresh();
    this.isSyncingPanel = false;
  }

  private deriveClouds(delta: number) {
    this.uCloudTravel.value.addScaledVector(
      this.uAmbientWindVelocity.value,
      delta,
    );
    this.cloudCover = parameters.cloudCoverRatio;
    const sunDimming = MathUtils.smoothstep(
      this.cloudCover,
      SUN_DIMMING_START_COVER,
      SUN_HIDDEN_COVER,
    );
    this.sunThroughClouds = 1 - sunDimming;
    this.uSunThroughClouds.value = this.sunThroughClouds;
  }

  private deriveGroundWater(delta: number) {
    const { groundWater } = this;
    const hours = (delta * GROUND_WATER_TIME_SCALE) / SECONDS_PER_HOUR;
    const meltWater = this.deriveSnowpack(hours);
    const rain = this.uRainRate.value;
    const evaporation = this.computeEvaporationRate();
    const filmChange = (rain - evaporation) * hours + meltWater;
    const film = groundWater.filmMillimeters + filmChange;
    groundWater.filmMillimeters = MathUtils.clamp(
      film,
      0,
      FILM_WATER_IN_MILLIMETERS,
    );
    const puddleLoss = evaporation + DRAINAGE_IN_MILLIMETERS_PER_HOUR;
    const puddleChange = (rain - puddleLoss) * hours + meltWater;
    const puddle = groundWater.puddleMillimeters + puddleChange;
    groundWater.puddleMillimeters = MathUtils.clamp(
      puddle,
      0,
      FULL_PUDDLE_WATER_IN_MILLIMETERS,
    );
    this.uWetness.value = MathUtils.smoothstep(
      groundWater.filmMillimeters,
      0,
      FILM_WATER_IN_MILLIMETERS,
    );
    this.uPuddleLevel.value = MathUtils.smoothstep(
      groundWater.puddleMillimeters,
      0,
      FULL_PUDDLE_WATER_IN_MILLIMETERS,
    );

    this.panelRefreshSeconds += delta;
    if (this.panelRefreshSeconds < PANEL_REFRESH_SECONDS) return;
    this.panelRefreshSeconds = 0;
    for (const binding of this.groundWaterBindings) binding.refresh();
  }

  private deriveSnowpack(hours: number) {
    const { snowpack } = this;
    const isSnowing = this.precipitationKind === "snow";
    const snowfall = isSnowing ? this.precipitationRate : 0;
    const temperature = parameters.airTemperatureInCelsius;
    const warmth = Math.max(temperature, 0);
    const airMelt = MELT_PER_DEGREE_IN_MILLIMETERS_PER_HOUR * warmth;
    const sunHeight = Math.max(this.sunDirection.y, 0);
    const sunMeltShare = MathUtils.smoothstep(
      temperature,
      SUN_MELT_START_IN_CELSIUS,
      SUN_MELT_FULL_IN_CELSIUS,
    );
    const sunMelt =
      SUN_MELT_IN_MILLIMETERS_PER_HOUR *
      sunHeight *
      this.sunThroughClouds *
      sunMeltShare;
    const rainMelt = this.uRainRate.value * RAIN_MELT_SHARE;
    const meltRate = airMelt + sunMelt + rainMelt;
    const melt = Math.min(meltRate * hours, snowpack.millimeters);
    const snow = snowpack.millimeters + snowfall * hours - melt;
    snowpack.millimeters = MathUtils.clamp(snow, 0, MAX_SNOW_IN_MILLIMETERS);
    this.uSnowCover.value = MathUtils.smoothstep(
      snowpack.millimeters,
      0,
      FULL_SNOW_COVER_IN_MILLIMETERS,
    );
    return melt;
  }

  private computeEvaporationRate() {
    const { airTemperatureInCelsius, humidityRatio } = parameters;
    const saturation = computeSaturationVaporPressure(airTemperatureInCelsius);
    const vaporDeficit = saturation * (1 - humidityRatio);
    const windSpeed = parameters.windSpeedInMetersPerSecond;
    const windBoost = 1 + WIND_EVAPORATION_PER_METER_PER_SECOND * windSpeed;
    const airEvaporation =
      EVAPORATION_PER_KILOPASCAL_IN_MILLIMETERS_PER_HOUR *
      vaporDeficit *
      windBoost;
    const sunHeight = Math.max(this.sunDirection.y, 0);
    const sunEvaporation =
      SUN_EVAPORATION_IN_MILLIMETERS_PER_HOUR *
      sunHeight *
      this.sunThroughClouds;
    return airEvaporation + sunEvaporation;
  }

  private deriveAir() {
    const { airTemperatureInCelsius, humidityRatio } = parameters;
    this.wetBulbTemperatureInCelsius = computeWetBulbTemperature(
      airTemperatureInCelsius,
      humidityRatio,
    );
    const cappedHumidity = Math.min(humidityRatio, 0.95);
    this.hazeGrowth = (1 - cappedHumidity) ** -0.5;
  }

  private derivePrecipitation() {
    this.precipitationRate = parameters.precipitationRateInMillimetersPerHour;
    this.precipitationKind = getPrecipitationKind(
      this.precipitationRate,
      this.wetBulbTemperatureInCelsius,
    );
    const isRaining = this.precipitationKind === "rain";
    this.uRainRate.value = isRaining ? this.precipitationRate : 0;
  }

  private deriveSun() {
    computeSunDirection(parameters.timeOfDayInHours, this.sunDirection);
    this.uNightShare.value = MathUtils.smoothstep(
      -this.sunDirection.y,
      0,
      Math.sin(MathUtils.degToRad(8)),
    );
  }

  private debugEnvironment(debugPanel: DebugPanel) {
    const folder = debugPanel.environment;
    const presetOptions = Object.fromEntries(
      Object.keys(WEATHER_PRESETS).map((name) => [name, name]),
    );
    folder
      .addBinding(this.presetSelection, "preset", {
        label: "Preset",
        options: presetOptions,
      })
      .on("change", ({ value }) => {
        if (!isWeatherPresetName(value)) return;
        this.applyPreset(value);
      });
    this.addWeatherBinding(folder, "timeOfDayInHours", {
      label: "Time",
      min: 0,
      max: 24,
      step: 0.25,
      format: formatHour,
    });
    folder.addBinding(dayCycle, "isRunning", { label: "Auto time" });
    folder.addBinding(dayCycle, "dayLengthInMinutes", {
      label: "Day length (minutes)",
      min: 0.5,
      max: 60,
      step: 0.5,
    });
    this.addWeatherBinding(folder, "airTemperatureInCelsius", {
      label: "Temperature",
      min: WEATHER_LIMITS.MIN_TEMPERATURE_IN_CELSIUS,
      max: WEATHER_LIMITS.MAX_TEMPERATURE_IN_CELSIUS,
      step: 0.5,
      format: formatCelsius,
    });
    this.addWeatherBinding(folder, "humidityRatio", {
      label: "Humidity",
      min: 0,
      max: 1,
      step: 0.01,
      format: formatPercent,
    });
    this.addWeatherBinding(folder, "cloudCoverRatio", {
      label: "Clouds",
      min: 0,
      max: 1,
      step: 0.01,
      format: formatPercent,
    });
    this.addWeatherBinding(folder, "precipitationRateInMillimetersPerHour", {
      label: "Precipitation",
      min: 0,
      max: WEATHER_LIMITS.MAX_PRECIPITATION_RATE,
      step: 0.5,
      format: formatRate,
    });
    this.addWeatherBinding(folder, "windSpeedInMetersPerSecond", {
      label: "Wind",
      min: 0,
      max: WEATHER_LIMITS.MAX_WIND_SPEED,
      step: 0.1,
      format: formatSpeed,
    });
    const filmBinding = folder.addBinding(this.groundWater, "filmMillimeters", {
      label: "Wet film",
      min: 0,
      max: FILM_WATER_IN_MILLIMETERS,
      step: 0.005,
      format: formatMillimeters,
    });
    const puddleBinding = folder.addBinding(
      this.groundWater,
      "puddleMillimeters",
      {
        label: "Puddle water",
        min: 0,
        max: FULL_PUDDLE_WATER_IN_MILLIMETERS,
        step: 0.01,
        format: formatMillimeters,
      },
    );
    const snowpackBinding = folder.addBinding(this.snowpack, "millimeters", {
      label: "Snowpack",
      min: 0,
      max: MAX_SNOW_IN_MILLIMETERS,
      step: 0.01,
      format: formatMillimeters,
    });
    this.groundWaterBindings.push(filmBinding, puddleBinding, snowpackBinding);
    folder.addBinding(this, "precipitationKind", {
      label: "Falling",
      readonly: true,
    });
  }

  private addWeatherBinding(
    folder: DebugFolder,
    key: WeatherKey,
    options: WeatherBindingOptions,
  ) {
    const binding = folder.addBinding(parameters, key, options);
    binding.on("change", () => this.onParameterChange(key));
    this.weatherBindings.push(binding);
  }
}

type WeatherBindingOptions = {
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
};

const getPrecipitationKind = (
  rate: number,
  wetBulbTemperature: number,
): PrecipitationKind => {
  if (rate <= 0) return "none";
  if (wetBulbTemperature <= SNOW_WET_BULB_IN_CELSIUS) return "snow";
  return "rain";
};

const formatPercent = (value: number) => `${Math.round(value * 100)}%`;
const formatCelsius = (value: number) => `${value.toFixed(1)} °C`;
const formatRate = (value: number) => `${value.toFixed(1)} mm/h`;
const formatMillimeters = (value: number) => `${value.toFixed(2)} mm`;
const formatSpeed = (value: number) => `${value.toFixed(1)} m/s`;
const formatHour = (value: number) => {
  const totalMinutes = Math.round(value * 60);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  const paddedMinutes = String(minutes).padStart(2, "0");
  return `${hours}:${paddedMinutes}`;
};

const isWeatherPresetName = (value: unknown): value is WeatherPresetName =>
  typeof value === "string" && value in WEATHER_PRESETS;

const easeOut = (progress: number) => 1 - (1 - progress) ** 3;

const getShortestHourChange = (fromHour: number, toHour: number) => {
  const hourChange = MathUtils.euclideanModulo(toHour - fromHour, 24);
  return hourChange > 12 ? hourChange - 24 : hourChange;
};

const computeSunDirection = (timeOfDayInHours: number, target: Vector3) => {
  const latitude = MathUtils.degToRad(LATITUDE_IN_DEGREES);
  const hourAngle = MathUtils.degToRad((timeOfDayInHours - 12) * 15);
  const east = -Math.sin(hourAngle);
  const north = -Math.cos(hourAngle) * Math.sin(latitude);
  const up = Math.cos(hourAngle) * Math.cos(latitude);
  const northOffset = MathUtils.degToRad(NORTH_OFFSET_IN_DEGREES);
  const cosine = Math.cos(northOffset);
  const sine = Math.sin(northOffset);
  const worldEast = east * cosine + north * sine;
  const worldNorth = north * cosine - east * sine;
  return target.set(worldEast, up, -worldNorth);
};
