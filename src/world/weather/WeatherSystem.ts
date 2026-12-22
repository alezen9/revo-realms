import { MathUtils, Vector2 } from "three";
import { uniform } from "three/tsl";
import { debugPanel, type DebugBinding } from "../../engine/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import { timeOfDay } from "../../engine/environment/TimeOfDay";
import { weatherState } from "../../engine/environment/weatherState";
import { framePipeline } from "../../engine/render/FramePipeline";
import { Lightning } from "./lightning/Lightning";
import { Rain } from "./rain/Rain";
import {
  createWeatherDerived,
  deriveWeather,
  type WeatherInputs,
} from "./weatherDerivation";
import { createWeatherDriver, driveWeather } from "./weatherDriver";
import {
  createWeatherMemory,
  rememberWeather,
  type WeatherMemory,
} from "./weatherMemory";
import { wind } from "./wind/Wind";
import { WindParticles } from "./wind/WindParticles";
import { WindStreaks } from "./wind/WindStreaks";

const CLOUD_WIND_SHARE = 0.4;
const HEAVY_RAIN_IN_MILLIMETERS_PER_HOUR = 8;
const HEAVY_SNOW_IN_MILLIMETERS_PER_HOUR = 3;
const FULL_SNOW_COVER_IN_METERS = 0.05;
const BLOWING_SNOW_WIND_IN_METERS_PER_SECOND = 10;
const WHITEOUT_WIND_IN_METERS_PER_SECOND = 18;
const INPUT_REFRESH_SECONDS = 1;

export class WeatherSystem {
  readonly sampleWind = wind.sample;
  readonly sampleGust = wind.sampleGust;
  readonly uWindDirection = wind.uDirection;
  readonly uWindStrength = wind.uStrength;
  readonly uBreeze = wind.uBreeze;
  readonly uWetness = uniform(0);
  readonly uSnowCover = uniform(0);
  readonly uFrost = uniform(0);
  readonly uGroundIce = uniform(0);
  readonly uLakeIce = uniform(0);
  readonly uDryness = uniform(0);

  private readonly inputs: WeatherInputs = {
    meanTemperatureInCelsius: 15,
    dewPointInCelsius: 8,
    pressureInHectopascals: 1013,
    instability: 0,
    windSpeedInMetersPerSecond: 3,
    windDirectionInRadians: Math.PI,
  };
  private readonly settings = { isEvolving: false };
  private readonly driver = createWeatherDriver();
  private readonly derived = createWeatherDerived();
  private readonly memory: WeatherMemory;
  private readonly nextBlowDirectionXZ = new Vector2(0, -1);
  private readonly lightning = new Lightning();
  private windStreaks?: WindStreaks;
  private windParticles?: WindParticles;
  private rain?: Rain;
  private readonly inputBindings: DebugBinding<number>[] = [];
  private inputRefreshElapsedSeconds = 0;

  constructor() {
    deriveWeather(this.derived, this.inputs, timeOfDay.hour);
    this.memory = createWeatherMemory(this.derived, this.inputs);
    if (TOOLING_FLAGS.debug) this.debug();
  }

  // streaks, particles and rain follow the player and read the frame, so they wait for both
  init = () => {
    this.windStreaks = new WindStreaks();
    this.windParticles = new WindParticles();
    this.rain = new Rain();
    framePipeline.setRain(this.rain);
  };

  setWindDirection = (directionXZ: Vector2) => {
    this.nextBlowDirectionXZ.copy(directionXZ);
  };

  blowWind = () => {
    if (wind.isBlowing) return;
    const { x, y } = this.nextBlowDirectionXZ;
    this.inputs.windDirectionInRadians = Math.atan2(x, y);
    wind.blow(this.nextBlowDirectionXZ);
  };

  update = (delta: number) => {
    const { inputs, derived, memory } = this;
    if (this.settings.isEvolving) this.evolve(delta);
    const { windDirectionInRadians, windSpeedInMetersPerSecond } = inputs;
    const { hour } = timeOfDay;
    deriveWeather(derived, inputs, hour);
    rememberWeather(memory, derived, inputs, delta);
    wind.update(delta, windDirectionInRadians, windSpeedInMetersPerSecond);

    this.uWetness.value = memory.wetness;
    this.uSnowCover.value = Math.min(
      memory.snowDepthInMeters / FULL_SNOW_COVER_IN_METERS,
      1,
    );
    this.uFrost.value = memory.frost;
    this.uGroundIce.value = memory.groundIce;
    this.uLakeIce.value = memory.lakeIce;
    this.uDryness.value =
      1 - MathUtils.smoothstep(memory.soilMoisture, 0.2, 0.45);

    weatherState.cloudCover = derived.cloudCover;
    weatherState.cloudSpeed = windSpeedInMetersPerSecond * CLOUD_WIND_SHARE;
    weatherState.cloudDirectionXZ.set(
      Math.sin(windDirectionInRadians),
      Math.cos(windDirectionInRadians),
    );
    weatherState.windVelocityXZ.copy(wind.velocityXZ);
    const blowingSnow =
      this.uSnowCover.value *
      MathUtils.smoothstep(
        wind.velocityXZ.length(),
        BLOWING_SNOW_WIND_IN_METERS_PER_SECOND,
        WHITEOUT_WIND_IN_METERS_PER_SECOND,
      );
    weatherState.mist = Math.max(derived.mist, blowingSnow);
    weatherState.humidHaze = Math.max(
      derived.humidHaze,
      derived.precipitationHaze,
    );
    this.lightning.update(delta, derived.lightningStrikesPerMinute);
    weatherState.lightningFlash = this.lightning.flash;
    weatherState.rainbow = derived.rainbow;

    this.windParticles?.update();
    this.windStreaks?.update(delta);
    if (!this.rain) return;
    const { precipitationRateInMillimetersPerHour, snowShare } = derived;
    const rainRate = precipitationRateInMillimetersPerHour * (1 - snowShare);
    const snowRate = precipitationRateInMillimetersPerHour * snowShare;
    this.rain.intensity = Math.min(
      rainRate / HEAVY_RAIN_IN_MILLIMETERS_PER_HOUR,
      1,
    );
    this.rain.snowIntensity = Math.min(
      snowRate / HEAVY_SNOW_IN_MILLIMETERS_PER_HOUR,
      1,
    );
  };

  private evolve = (delta: number) => {
    driveWeather(this.driver, this.inputs, delta, !wind.isBlowing);
    this.inputRefreshElapsedSeconds += delta;
    if (this.inputRefreshElapsedSeconds < INPUT_REFRESH_SECONDS) return;
    this.inputRefreshElapsedSeconds = 0;
    for (const binding of this.inputBindings) binding.refresh();
  };

  private debug = () => {
    const folder = debugPanel.world.addFolder({
      title: "Weather",
      expanded: false,
    });
    const { inputs, derived, inputBindings } = this;
    folder.addBinding(this.settings, "isEvolving", { label: "Evolve" });
    const temperatureBinding = folder.addBinding(
      inputs,
      "meanTemperatureInCelsius",
      {
        label: "Mean temperature (°C)",
        min: -25,
        max: 40,
        step: 0.5,
      },
    );
    const dewPointBinding = folder.addBinding(inputs, "dewPointInCelsius", {
      label: "Dew point (°C)",
      min: -30,
      max: 30,
      step: 0.5,
    });
    const pressureBinding = folder.addBinding(
      inputs,
      "pressureInHectopascals",
      {
        label: "Pressure (hPa)",
        min: 980,
        max: 1040,
        step: 1,
      },
    );
    const instabilityBinding = folder.addBinding(inputs, "instability", {
      label: "Instability",
      min: 0,
      max: 1,
      step: 0.01,
    });
    const windSpeedBinding = folder.addBinding(
      inputs,
      "windSpeedInMetersPerSecond",
      {
        label: "Wind speed (m/s)",
        min: 0,
        max: 30,
        step: 0.1,
      },
    );
    const windDirectionBinding = folder.addBinding(
      inputs,
      "windDirectionInRadians",
      {
        label: "Wind direction (rad)",
        min: -Math.PI,
        max: Math.PI,
        step: 0.01,
      },
    );

    inputBindings.push(
      temperatureBinding,
      dewPointBinding,
      pressureBinding,
      instabilityBinding,
      windSpeedBinding,
      windDirectionBinding,
    );

    const readouts = folder.addFolder({ title: "Derived", expanded: false });
    const readout = { readonly: true, format: formatReadout };
    readouts.addBinding(derived, "airTemperatureInCelsius", {
      ...readout,
      label: "Air temperature (°C)",
    });
    readouts.addBinding(derived, "relativeHumidity", {
      ...readout,
      label: "Relative humidity",
    });
    readouts.addBinding(derived, "wetBulbTemperatureInCelsius", {
      ...readout,
      label: "Wet bulb (°C)",
    });
    readouts.addBinding(derived, "cloudBaseHeightInMeters", {
      ...readout,
      label: "Cloud base (m)",
    });
    readouts.addBinding(derived, "cloudCover", {
      ...readout,
      label: "Cloud cover",
    });
    readouts.addBinding(derived, "convection", {
      ...readout,
      label: "Convection",
    });
    readouts.addBinding(derived, "precipitationRateInMillimetersPerHour", {
      ...readout,
      label: "Precipitation (mm/h)",
    });
    readouts.addBinding(derived, "snowShare", {
      ...readout,
      label: "Snow share",
    });
    readouts.addBinding(derived, "lightningStrikesPerMinute", {
      ...readout,
      label: "Lightning (per minute)",
    });
    readouts.addBinding(derived, "rainbow", { ...readout, label: "Rainbow" });
    readouts.addBinding(derived, "mist", { ...readout, label: "Mist" });

    const { memory } = this;
    const remembered = folder.addFolder({ title: "Memory", expanded: false });
    remembered.addBinding(memory, "surfaceTemperatureInCelsius", {
      ...readout,
      label: "Surface (°C)",
    });
    remembered.addBinding(memory, "waterTemperatureInCelsius", {
      ...readout,
      label: "Lake water (°C)",
    });
    remembered.addBinding(memory, "wetness", { ...readout, label: "Wetness" });
    remembered.addBinding(memory, "snowDepthInMeters", {
      ...readout,
      label: "Snow depth (m)",
    });
    remembered.addBinding(memory, "groundIce", {
      ...readout,
      label: "Ground ice",
    });
    remembered.addBinding(memory, "frost", { ...readout, label: "Frost" });
    remembered.addBinding(memory, "lakeIce", { ...readout, label: "Lake ice" });
    remembered.addBinding(memory, "soilMoisture", {
      ...readout,
      label: "Soil moisture",
    });
  };
}

const formatReadout = (value: number) => value.toFixed(2);

export const weatherSystem = new WeatherSystem();
