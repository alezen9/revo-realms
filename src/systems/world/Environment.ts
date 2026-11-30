import { MathUtils, Vector2, Vector3 } from "three";
import { uniform } from "three/tsl";
import type { State } from "../../Game";
import type { DebugPanel } from "../debug/DebugPanel";
import type { EventBus } from "../events/EventBus";
import type { Wind } from "./Wind";

const SUN_REFERENCE_ELEVATION_IN_DEGREES = 19.4712;
const RAYLEIGH_OPTICAL_DEPTH = new Vector3(0.042, 0.099, 0.245);
const DRY_AEROSOL_OPTICAL_DEPTH = 0.0685112;
const DRY_HAZE_EXTINCTION_PER_METER = 0.0094855;
const MIST_EXTINCTION_PER_METER = 0.085;
const KOSCHMIEDER_CONTRAST = 3.912;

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

  relativeHumidityRatio = 0;
  visibilityInMeters = 0;
  fogDensity = 0;
  sunDirection = new Vector3();
  sunLightTint = new Vector3();
  skyLightRatio = 1;

  private wind: Wind;
  private aerosolOpticalDepth = 0;
  private sunExtinction = new Vector3();
  private referenceSunExtinction = new Vector3();

  constructor(eventBus: EventBus, wind: Wind, debugPanel: DebugPanel) {
    this.wind = wind;
    this.deriveAir();
    computeSunExtinction(
      SUN_REFERENCE_ELEVATION_IN_DEGREES,
      this.aerosolOpticalDepth,
      this.referenceSunExtinction,
    );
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

    this.deriveAir();
    this.deriveSun();
  };

  private deriveAir() {
    const { airTemperatureInCelsius, dewPointInCelsius } = parameters;
    const dewPoint = Math.min(dewPointInCelsius, airTemperatureInCelsius);
    const saturationVaporPressure = computeSaturationVaporPressure(
      airTemperatureInCelsius,
    );
    const vaporPressure = computeSaturationVaporPressure(dewPoint);
    this.relativeHumidityRatio = vaporPressure / saturationVaporPressure;
    const cappedHumidity = Math.min(this.relativeHumidityRatio, 0.95);
    const hazeGrowth = (1 - cappedHumidity) ** -0.5;
    this.aerosolOpticalDepth = DRY_AEROSOL_OPTICAL_DEPTH * hazeGrowth;

    const saturationGap = airTemperatureInCelsius - dewPoint;
    const windSpeed = this.uWindVelocity.value.length();
    const nearSaturation = 1 - MathUtils.smoothstep(saturationGap, 0.5, 2.5);
    const calm = 1 - MathUtils.smoothstep(windSpeed, 2, 6);
    const mist = nearSaturation * calm;
    const hazeExtinction = DRY_HAZE_EXTINCTION_PER_METER * hazeGrowth;
    const mistExtinction = MIST_EXTINCTION_PER_METER * mist;
    const extinction = hazeExtinction + mistExtinction;
    this.visibilityInMeters = KOSCHMIEDER_CONTRAST / extinction;
    this.fogDensity = Math.sqrt(KOSCHMIEDER_CONTRAST) / this.visibilityInMeters;
  }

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
    const { sunExtinction, referenceSunExtinction } = this;
    computeSunExtinction(
      sunElevationInDegrees,
      this.aerosolOpticalDepth,
      sunExtinction,
    );
    this.sunLightTint.set(
      Math.exp(referenceSunExtinction.x - sunExtinction.x),
      Math.exp(referenceSunExtinction.y - sunExtinction.y),
      Math.exp(referenceSunExtinction.z - sunExtinction.z),
    );
  }

  private debugEnvironment(debugPanel: DebugPanel) {
    const folder = debugPanel.world.addFolder({
      title: "Environment",
      expanded: false,
    });
    const air = folder.addFolder({ title: "Air" });
    air.addBinding(parameters, "airTemperatureInCelsius", {
      label: "Temperature",
      min: -25,
      max: 45,
      step: 0.5,
    });
    air.addBinding(parameters, "dewPointInCelsius", {
      label: "Dew point",
      min: -30,
      max: 45,
      step: 0.1,
    });
    air.addBinding(this, "relativeHumidityRatio", {
      label: "Humidity",
      readonly: true,
      format: (value: number) => `${Math.round(value * 100)}%`,
    });
    air.addBinding(this, "visibilityInMeters", {
      label: "Visibility",
      readonly: true,
      format: (value: number) => `${Math.round(value)} m`,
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

const computeSaturationVaporPressure = (temperatureInCelsius: number) =>
  0.61094 *
  Math.exp((17.625 * temperatureInCelsius) / (243.04 + temperatureInCelsius));

const computeSunExtinction = (
  elevationInDegrees: number,
  aerosolOpticalDepth: number,
  target: Vector3,
) => {
  const airMass = computeAirMass(elevationInDegrees);
  return target
    .copy(RAYLEIGH_OPTICAL_DEPTH)
    .addScalar(aerosolOpticalDepth)
    .multiplyScalar(airMass);
};
