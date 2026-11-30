import { Vector2 } from "three";
import { uniform } from "three/tsl";
import type { State } from "../../Game";
import type { DebugPanel } from "../debug/DebugPanel";
import type { EventBus } from "../events/EventBus";
import type { Wind } from "./Wind";

const parameters = {
  airTemperatureInCelsius: 22,
  dewPointInCelsius: 12,
  ambientWindSpeedInMetersPerSecond: 3,
  boostWindSpeedInMetersPerSecond: 6,
  windFieldSizeInMeters: 96,
  windVariationRatio: 0.35,
  cloudCoverRatio: 0.15,
  precipitationRateInMillimetersPerHour: 0,
  sunAzimuthInDegrees: 135,
  sunElevationInDegrees: 19.5,
};

export class Environment {
  uWindVelocity = uniform(new Vector2());
  uWindTravel = uniform(new Vector2());
  uWindFieldSize = uniform(parameters.windFieldSizeInMeters);
  uWindVariation = uniform(parameters.windVariationRatio);

  private wind: Wind;

  constructor(eventBus: EventBus, wind: Wind, debugPanel: DebugPanel) {
    this.wind = wind;
    eventBus.on("engine-render-update", this.onEngineUpdate);
    this.debugEnvironment(debugPanel);
  }

  private onEngineUpdate = ({ delta }: State) => {
    const { uDirection, uIntensityDirectional } = this.wind;
    const boostSpeed =
      uIntensityDirectional.value * parameters.boostWindSpeedInMetersPerSecond;
    const speed = parameters.ambientWindSpeedInMetersPerSecond + boostSpeed;
    this.uWindVelocity.value.copy(uDirection.value).multiplyScalar(speed);
    this.uWindTravel.value.addScaledVector(this.uWindVelocity.value, delta);
    this.uWindFieldSize.value = parameters.windFieldSizeInMeters;
    this.uWindVariation.value = parameters.windVariationRatio;
  };

  private debugEnvironment(debugPanel: DebugPanel) {
    const folder = debugPanel.world.addFolder({
      title: "Environment",
      expanded: false,
    });
    const wind = folder.addFolder({ title: "Wind" });
    wind.addBinding(parameters, "ambientWindSpeedInMetersPerSecond", {
      label: "Ambient speed",
      min: 0,
      max: 25,
      step: 0.1,
    });
    wind.addBinding(parameters, "boostWindSpeedInMetersPerSecond", {
      label: "Boost speed",
      min: 0,
      max: 20,
      step: 0.1,
    });
    wind.addBinding(parameters, "windFieldSizeInMeters", {
      label: "Field size",
      min: 8,
      max: 512,
      step: 1,
    });
    wind.addBinding(parameters, "windVariationRatio", {
      label: "Variation",
      min: 0,
      max: 1,
      step: 0.01,
    });
  }
}
