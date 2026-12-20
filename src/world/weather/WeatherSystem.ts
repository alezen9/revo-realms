import { Vector2 } from "three";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import { wind } from "./wind/Wind";

export class WeatherSystem {
  readonly sampleWind = wind.sample;
  readonly uBlowDirection = wind.uBlowDirection;
  readonly uBlowStrength = wind.uBlowStrength;
  readonly uBlowFadeInProgress = wind.uBlowFadeInProgress;
  readonly uBlowFadeOutProgress = wind.uBlowFadeOutProgress;

  private readonly inputs = {
    // meanTemperatureInCelsius: 15,
    // dewPointInCelsius: 8,
    // pressureInHectopascals: 1013,
    // instability: 0,
    windSpeedInMetersPerSecond: 3,
    windDirectionInRadians: 0,
  };
  private readonly nextBlowDirectionXZ = new Vector2(0, -1);

  constructor() {
    if (TOOLING_FLAGS.debug) this.debug();
  }

  get blowSpeedInMetersPerSecond() {
    return wind.blowSpeedInMetersPerSecond;
  }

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
    const { windDirectionInRadians, windSpeedInMetersPerSecond } = this.inputs;
    wind.update(delta, windDirectionInRadians, windSpeedInMetersPerSecond);
  };

  private debug = () => {
    const folder = debugPanel.world.addFolder({
      title: "Weather",
      expanded: false,
    });
    folder.addBinding(this.inputs, "windSpeedInMetersPerSecond", {
      label: "Wind speed (m/s)",
      min: 0,
      max: 30,
      step: 0.1,
    });
    folder.addBinding(this.inputs, "windDirectionInRadians", {
      label: "Wind direction (rad)",
      min: -Math.PI,
      max: Math.PI,
      step: 0.01,
    });
  };
}

export const weatherSystem = new WeatherSystem();
