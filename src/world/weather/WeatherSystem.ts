import { MathUtils, type Vector2 } from "three";
import { Fn, uniform } from "three/tsl";
import type { Node } from "three/webgpu";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import {
  SECONDS_PER_HOUR,
  timeOfDay,
} from "../../engine/environment/TimeOfDay";
import { weatherState } from "../../engine/environment/weatherState";
import { uGameDeltaTimeInSeconds } from "../../engine/time/gameTime";
import { Puddles } from "./rain/Puddles";
import { Rain } from "./rain/Rain";
import { wind } from "./wind/Wind";
import { WindParticles } from "./wind/WindParticles";
import { WindStreaks } from "./wind/WindStreaks";

const TEMPERATURE_RANGE_IN_CELSIUS = { min: 5, max: 30 };
const HUMIDITY_RANGE = { min: 0.2, max: 1 };
const WIND_SPEED_RANGE_IN_METERS_PER_SECOND = { min: 1, max: 8 };
const SHORTEST_CHANGE_HOURS = 2;
const LONGEST_CHANGE_HOURS = 6;
const CLEAR_SKY_HUMIDITY = 0.3;
const CLOSED_SKY_HUMIDITY = 0.85;
const CLOUD_WIND_SHARE = 0.4;
const DAWN_HOUR = 5.5;
const MIST_HUMIDITY = 0.5;
const HOT_TEMPERATURE_IN_CELSIUS = 30;
const DRYING_WIND_IN_METERS_PER_SECOND = 10;
const RAIN_SOAKING_PER_HOUR = 2;
const DEW_SOAKING_PER_HOUR = 0.45;
const DRYING_PER_HOUR = 0.3;
const PUDDLE_FILLING_PER_HOUR = 1;
const PUDDLE_DRYING_SHARE = 0.35;
const SLIDERS_REFRESH_MILLISECONDS = 100;

export class WeatherSystem {
  private readonly debugFolder = debugPanel.weather.addFolder({
    title: "Weather",
    expanded: true,
  });
  private readonly puddles = new Puddles();

  readonly sampleWind = wind.sample;
  readonly sampleGust = wind.sampleGust;
  readonly uWindDirectionXZ = wind.uDirectionXZ;
  readonly uLightWindFactor = wind.uLightWindFactor;
  readonly uStrongWindFactor = wind.uStrongWindFactor;
  readonly uWetness = uniform(0);
  readonly getPuddleDepth = this.puddles.getDepth;
  readonly getPuddleWater = this.puddles.getWater;
  precipitation = 0;

  private readonly inputs = {
    temperature: 15,
    humidity: 0.5,
    windSpeed: 3,
    windDirection: Math.PI,
  };
  private readonly changePerHour = {
    temperature: 0,
    humidity: 0,
    windSpeed: 0,
  };
  private hoursUntilNextChange = 0;

  private readonly windStreaks = new WindStreaks();
  private readonly windParticles = new WindParticles();
  private readonly rain = new Rain();

  constructor() {
    if (TOOLING_FLAGS.debug) this.debug();
  }

  getGroundWetness = Fn<[puddleDepth: Node<"float">], Node<"float">>(
    ([puddleDepth]) => {
      const dampness = this.puddles.getDampness(puddleDepth);
      return this.uWetness.max(dampness);
    },
  );

  blowWind(directionXZ: Vector2) {
    if (wind.isBlowing) return;
    this.inputs.windDirection = Math.atan2(directionXZ.x, directionXZ.y);
    wind.blow(directionXZ);
  }

  update() {
    this.changeInputs();

    const { uWetness } = this;
    const { temperature, humidity, windSpeed, windDirection } = this.inputs;
    const hoursPassed = uGameDeltaTimeInSeconds.value / SECONDS_PER_HOUR;

    const cloudCover = MathUtils.smoothstep(
      humidity,
      CLEAR_SKY_HUMIDITY,
      CLOSED_SKY_HUMIDITY,
    );
    const rainAmount = MathUtils.smoothstep(humidity, CLOSED_SKY_HUMIDITY, 1);

    const hoursFromDawn = Math.abs(timeOfDay.hour - DAWN_HOUR);
    const dawn = 1 - MathUtils.smoothstep(hoursFromDawn, 1, 3.2);
    const calm = 1 - MathUtils.smoothstep(windSpeed, 3.5, 7);
    const moisture = Math.min(humidity / MIST_HUMIDITY, 1);
    const mist = dawn * calm * moisture;

    const warmth = MathUtils.clamp(
      temperature / HOT_TEMPERATURE_IN_CELSIUS,
      0,
      1,
    );
    const airing = warmth + windSpeed / DRYING_WIND_IN_METERS_PER_SECOND;
    const drying = (1 - humidity) * airing * DRYING_PER_HOUR;
    const raining = rainAmount * RAIN_SOAKING_PER_HOUR;
    const dewing = mist * DEW_SOAKING_PER_HOUR;
    const wetnessChange = (raining + dewing - drying) * hoursPassed;
    uWetness.value = MathUtils.clamp(uWetness.value + wetnessChange, 0, 1);

    const filling = rainAmount * PUDDLE_FILLING_PER_HOUR;
    const shrinking = drying * PUDDLE_DRYING_SHARE;
    const fullnessChange = (filling - shrinking) * hoursPassed;
    this.puddles.update(fullnessChange);

    wind.update(windDirection, windSpeed);
    this.windParticles.update();
    this.windStreaks.update();
    this.rain.update(rainAmount);
    this.precipitation = rainAmount;

    weatherState.cloudCover = cloudCover;
    weatherState.cloudVelocityXZ
      .copy(wind.breezeVelocityXZ)
      .multiplyScalar(CLOUD_WIND_SHARE);
    weatherState.windVelocityXZ.copy(wind.uVelocityXZ.value);
    weatherState.mist = mist;
    weatherState.humidHaze = rainAmount;
  }

  private changeInputs() {
    const { inputs, changePerHour } = this;
    const hoursPassed = uGameDeltaTimeInSeconds.value / SECONDS_PER_HOUR;
    this.hoursUntilNextChange -= hoursPassed;
    if (this.hoursUntilNextChange < 0) this.startNextChange();

    inputs.temperature = MathUtils.clamp(
      inputs.temperature + changePerHour.temperature * hoursPassed,
      TEMPERATURE_RANGE_IN_CELSIUS.min,
      TEMPERATURE_RANGE_IN_CELSIUS.max,
    );
    inputs.humidity = MathUtils.clamp(
      inputs.humidity + changePerHour.humidity * hoursPassed,
      HUMIDITY_RANGE.min,
      HUMIDITY_RANGE.max,
    );
    inputs.windSpeed = MathUtils.clamp(
      inputs.windSpeed + changePerHour.windSpeed * hoursPassed,
      WIND_SPEED_RANGE_IN_METERS_PER_SECOND.min,
      WIND_SPEED_RANGE_IN_METERS_PER_SECOND.max,
    );
  }

  private startNextChange() {
    const { inputs, changePerHour } = this;
    const hours = MathUtils.randFloat(
      SHORTEST_CHANGE_HOURS,
      LONGEST_CHANGE_HOURS,
    );
    const nextTemperature = MathUtils.randFloat(
      TEMPERATURE_RANGE_IN_CELSIUS.min,
      TEMPERATURE_RANGE_IN_CELSIUS.max,
    );
    const nextHumidity = MathUtils.randFloat(
      HUMIDITY_RANGE.min,
      HUMIDITY_RANGE.max,
    );
    const nextWindSpeed = MathUtils.randFloat(
      WIND_SPEED_RANGE_IN_METERS_PER_SECOND.min,
      WIND_SPEED_RANGE_IN_METERS_PER_SECOND.max,
    );
    changePerHour.temperature = (nextTemperature - inputs.temperature) / hours;
    changePerHour.humidity = (nextHumidity - inputs.humidity) / hours;
    changePerHour.windSpeed = (nextWindSpeed - inputs.windSpeed) / hours;
    this.hoursUntilNextChange = hours;
  }

  private debug() {
    const { inputs, debugFolder } = this;
    debugFolder.addBinding(inputs, "temperature", {
      ...TEMPERATURE_RANGE_IN_CELSIUS,
      label: "Temperature (°C)",
      step: 0.5,
    });
    debugFolder.addBinding(inputs, "humidity", {
      ...HUMIDITY_RANGE,
      label: "Humidity",
      step: 0.01,
    });
    debugFolder.addBinding(inputs, "windSpeed", {
      ...WIND_SPEED_RANGE_IN_METERS_PER_SECOND,
      label: "Wind speed (m/s)",
      step: 0.1,
    });
    debugFolder.addBinding(inputs, "windDirection", {
      label: "Wind direction (rad)",
      min: -Math.PI,
      max: Math.PI,
      step: 0.01,
    });
    window.setInterval(this.refreshSliders, SLIDERS_REFRESH_MILLISECONDS);
  }

  private refreshSliders = () => this.debugFolder.refresh();
}

export const weatherSystem = new WeatherSystem();
