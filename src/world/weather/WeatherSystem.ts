import { debugPanel } from "../../engine/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import { wind } from "./wind/Wind";
import { guidingWind } from "../guidingWind/GuidingWind";
import { MathUtils } from "three";

const MIN_GUIDING_WIND_SPEED_IN_METERS_PER_SECOND = 18;

export const weatherConditions = {
  windSpeedInMetersPerSecond: 3,
  windDirectionInRadians: 0,
};

export class WeatherSystem {
  constructor() {
    if (TOOLING_FLAGS.debug) this.debug();
  }

  get guidingWindSpeedInMetersPerSecond() {
    return Math.max(
      weatherConditions.windSpeedInMetersPerSecond,
      MIN_GUIDING_WIND_SPEED_IN_METERS_PER_SECOND,
    );
  }

  update = () => {
    const { windDirectionInRadians, windSpeedInMetersPerSecond } =
      weatherConditions;
    const guidingDirectionInRadians = Math.atan2(
      guidingWind.uDirection.value.x,
      guidingWind.uDirection.value.y,
    );
    const directionDifferenceInRadians =
      guidingDirectionInRadians - windDirectionInRadians;
    const shortestDirectionDifferenceInRadians = Math.atan2(
      Math.sin(directionDifferenceInRadians),
      Math.cos(directionDifferenceInRadians),
    );
    const effectiveWindDirectionInRadians =
      windDirectionInRadians +
      shortestDirectionDifferenceInRadians *
        guidingWind.uIntensityDirectional.value;
    const effectiveWindSpeedInMetersPerSecond = MathUtils.lerp(
      windSpeedInMetersPerSecond,
      this.guidingWindSpeedInMetersPerSecond,
      guidingWind.uIntensityDirectional.value,
    );

    wind.update(
      effectiveWindDirectionInRadians,
      effectiveWindSpeedInMetersPerSecond,
    );
  };

  private debug = () => {
    const folder = debugPanel.world.addFolder({
      title: "Weather",
      expanded: false,
    });
    folder.addBinding(weatherConditions, "windSpeedInMetersPerSecond", {
      label: "Wind speed (m/s)",
      min: 0,
      max: 30,
      step: 0.1,
    });
    folder.addBinding(weatherConditions, "windDirectionInRadians", {
      label: "Wind direction (rad)",
      min: -Math.PI,
      max: Math.PI,
      step: 0.01,
    });
  };
}

export const weatherSystem = new WeatherSystem();
