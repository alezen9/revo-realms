import { MathUtils, type Vector2 } from "three";
import { uniform } from "three/tsl";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import {
  SECONDS_PER_HOUR,
  timeOfDay,
} from "../../engine/environment/TimeOfDay";
import { weatherState } from "../../engine/environment/weatherState";
import {
  uGameDeltaTimeInSeconds,
  uGameTimeInSeconds,
} from "../../engine/loop/gameTime";
import { framePipeline } from "../../engine/render/FramePipeline";
import { Rain } from "./rain/Rain";
import { wind } from "./wind/Wind";
import { WindParticles } from "./wind/WindParticles";
import { WindStreaks } from "./wind/WindStreaks";

const SLOW_CHANGE_HOURS = 18;
const QUICK_CHANGE_HOURS = 7.6;
const CLEAR_SKY_HUMIDITY = 0.3;
const CLOSED_SKY_HUMIDITY = 0.85;
const CLOUD_WIND_SHARE = 0.4;
const DAWN_HOUR = 5.5;
const MIST_HUMIDITY = 0.5;
const HOT_TEMPERATURE = 30;
const STRONG_WIND_SPEED = 10;
const RAIN_SOAKING_PER_HOUR = 2;
const DEW_SOAKING_PER_HOUR = 0.45;
const DRYING_PER_HOUR = 0.3;

export class WeatherSystem {
  readonly sampleWind = wind.sample;
  readonly sampleGust = wind.sampleGust;
  readonly uWindDirection = wind.uDirection;
  readonly uWindStrength = wind.uStrength;
  readonly uBreeze = wind.uBreeze;
  readonly uWetness = uniform(0);

  private readonly inputs = {
    temperature: 15,
    humidity: 0.5,
    windSpeed: 3,
    windDirection: Math.PI,
    changeability: 0.5,
  };
  private windStreaks?: WindStreaks;
  private windParticles?: WindParticles;
  private rain?: Rain;

  constructor() {
    if (TOOLING_FLAGS.debug) this.debug();
  }

  // streaks, particles and rain follow the player and read the frame, so they wait for both
  init = () => {
    this.windStreaks = new WindStreaks();
    this.windParticles = new WindParticles();
    this.rain = new Rain();
    framePipeline.setRain(this.rain);
  };

  blowWind = (directionXZ: Vector2) => {
    if (wind.isBlowing) return;
    this.inputs.windDirection = Math.atan2(directionXZ.x, directionXZ.y);
    wind.blow(directionXZ);
  };

  update = () => {
    const { inputs, uWetness } = this;
    const hoursPlayed = uGameTimeInSeconds.value / SECONDS_PER_HOUR;
    const hoursPassed = uGameDeltaTimeInSeconds.value / SECONDS_PER_HOUR;

    const angle = hoursPlayed * 2 * Math.PI;
    const slowChange = Math.sin(angle / SLOW_CHANGE_HOURS);
    const quickChange = Math.sin(angle / QUICK_CHANGE_HOURS);
    const dryness = ((slowChange + quickChange) / 2) * inputs.changeability;
    const humidity = MathUtils.clamp(inputs.humidity - dryness, 0, 1);
    const windSpeed = inputs.windSpeed * (1 - dryness);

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

    const warmth = MathUtils.clamp(inputs.temperature / HOT_TEMPERATURE, 0, 1);
    const airing = warmth + windSpeed / STRONG_WIND_SPEED;
    const drying = (1 - humidity) * airing * DRYING_PER_HOUR;
    const raining = rainAmount * RAIN_SOAKING_PER_HOUR;
    const dewing = mist * DEW_SOAKING_PER_HOUR;
    const wetnessChange = (raining + dewing - drying) * hoursPassed;
    uWetness.value = MathUtils.clamp(uWetness.value + wetnessChange, 0, 1);

    wind.update(inputs.windDirection, windSpeed);
    this.windParticles?.update();
    this.windStreaks?.update();
    this.rain?.update(rainAmount, wind.velocityXZ);

    weatherState.cloudCover = cloudCover;
    weatherState.cloudVelocityXZ
      .copy(wind.breezeVelocityXZ)
      .multiplyScalar(CLOUD_WIND_SHARE);
    weatherState.windVelocityXZ.copy(wind.velocityXZ);
    weatherState.mist = mist;
    weatherState.humidHaze = rainAmount;
  };

  private debug = () => {
    const { inputs } = this;
    const folder = debugPanel.world.addFolder({
      title: "Weather",
      expanded: false,
    });
    folder.addBinding(inputs, "temperature", {
      label: "Temperature (°C)",
      min: 0,
      max: 40,
      step: 0.5,
    });
    folder.addBinding(inputs, "humidity", {
      label: "Humidity",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(inputs, "windSpeed", {
      label: "Wind speed (m/s)",
      min: 0,
      max: 30,
      step: 0.1,
    });
    folder.addBinding(inputs, "windDirection", {
      label: "Wind direction (rad)",
      min: -Math.PI,
      max: Math.PI,
      step: 0.01,
    });
    folder.addBinding(inputs, "changeability", {
      label: "Changes by itself",
      min: 0,
      max: 1,
      step: 0.01,
    });
  };
}

export const weatherSystem = new WeatherSystem();
