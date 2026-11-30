import { MathUtils, Vector2, Vector3 } from "three";
import { uniform } from "three/tsl";
import type { State } from "../../Game";
import type { DebugPanel } from "../debug/DebugPanel";
import type { EventBus } from "../events/EventBus";
import type { Wind } from "./Wind";

const SUN_REFERENCE_ELEVATION_IN_DEGREES = 19.4712;
const RAYLEIGH_OPTICAL_DEPTH = new Vector3(0.042, 0.099, 0.245);
const AEROSOL_OPTICAL_DEPTH = 0.1;
const SUN_OPTICAL_DEPTH = RAYLEIGH_OPTICAL_DEPTH.clone().addScalar(
  AEROSOL_OPTICAL_DEPTH,
);

const parameters = {
  airTemperatureInCelsius: 22,
  dewPointInCelsius: 12,
  ambientWindSpeedInMetersPerSecond: 3,
  boostWindSpeedInMetersPerSecond: 6,
  windFieldSizeInMeters: 96,
  windVariationRatio: 0.1,
  cloudCoverRatio: 0.15,
  precipitationRateInMillimetersPerHour: 0,
  sunAzimuthInDegrees: 135,
  sunElevationInDegrees: SUN_REFERENCE_ELEVATION_IN_DEGREES,
  nightSkyLightRatio: 0.1,
};

export class Environment {
  uWindVelocity = uniform(new Vector2());
  uWindTravel = uniform(new Vector2());
  uWindFieldSize = uniform(parameters.windFieldSizeInMeters);
  uWindVariation = uniform(parameters.windVariationRatio);

  sunDirection = new Vector3();
  sunLightTint = new Vector3();
  skyLightRatio = 1;

  private wind: Wind;
  private referenceAirMass = computeAirMass(SUN_REFERENCE_ELEVATION_IN_DEGREES);

  constructor(eventBus: EventBus, wind: Wind, debugPanel: DebugPanel) {
    this.wind = wind;
    this.deriveSun();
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

    this.deriveSun();
  };

  private deriveSun() {
    const { sunAzimuthInDegrees, sunElevationInDegrees, nightSkyLightRatio } =
      parameters;
    const azimuth = MathUtils.degToRad(sunAzimuthInDegrees);
    const elevation = MathUtils.degToRad(sunElevationInDegrees);
    const horizontalShare = Math.cos(elevation);
    this.sunDirection.set(
      Math.sin(azimuth) * horizontalShare,
      Math.sin(elevation),
      -Math.cos(azimuth) * horizontalShare,
    );

    const daylight = MathUtils.smoothstep(sunElevationInDegrees, -6, 10);
    this.skyLightRatio = MathUtils.lerp(nightSkyLightRatio, 1, daylight);

    if (sunElevationInDegrees <= 0) {
      this.sunLightTint.setScalar(0);
      return;
    }
    const airMass = computeAirMass(sunElevationInDegrees);
    const extraAirMass = airMass - this.referenceAirMass;
    this.sunLightTint.set(
      Math.exp(-SUN_OPTICAL_DEPTH.x * extraAirMass),
      Math.exp(-SUN_OPTICAL_DEPTH.y * extraAirMass),
      Math.exp(-SUN_OPTICAL_DEPTH.z * extraAirMass),
    );
  }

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

    const sun = folder.addFolder({ title: "Sun" });
    sun.addBinding(parameters, "sunAzimuthInDegrees", {
      label: "Azimuth",
      min: 0,
      max: 360,
      step: 1,
    });
    sun.addBinding(parameters, "sunElevationInDegrees", {
      label: "Elevation",
      min: -30,
      max: 90,
      step: 0.5,
    });
    sun.addBinding(parameters, "nightSkyLightRatio", {
      label: "Night sky light",
      min: 0,
      max: 1,
      step: 0.01,
    });
  }
}

const computeAirMass = (elevationInDegrees: number) => {
  const elevation = MathUtils.degToRad(elevationInDegrees);
  const horizonTerm = 0.50572 * (elevationInDegrees + 6.07995) ** -1.6364;
  return 1 / (Math.sin(elevation) + horizonTerm);
};
