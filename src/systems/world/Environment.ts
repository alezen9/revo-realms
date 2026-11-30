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
const CLOUD_OPTICAL_DEPTH = 8;
const NOISE_ATLAS_G_MIP3_QUANTILES = [
  0, 0.373, 0.396, 0.404, 0.424, 0.431, 0.443, 0.451, 0.467, 0.471, 0.486,
  0.498, 0.51, 0.514, 0.533, 0.541, 0.557, 0.576, 0.6, 0.627, 1,
];

export const CLOUD_NOISE_MIP_LEVEL = 3;

const parameters = {
  airTemperatureInCelsius: 22,
  dewPointInCelsius: 12,
  ambientWindSpeedInMetersPerSecond: 3,
  boostWindSpeedInMetersPerSecond: 6,
  windFieldSizeInMeters: 96,
  windVariationRatio: 0.1,
  cloudCoverRatio: 0.15,
  cloudHeightInMeters: 300,
  cloudFieldSizeInMeters: 1500,
  cloudSpeedRatio: 0.7,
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
  uCloudTravel = uniform(new Vector2());
  uCloudHeight = uniform(parameters.cloudHeightInMeters);
  uCloudFieldSize = uniform(parameters.cloudFieldSizeInMeters);
  uCloudThreshold = uniform(1);

  relativeHumidityRatio = 0;
  visibilityInMeters = 0;
  fogDensity = 0;
  sunDirection = new Vector3();
  sunLightTint = new Vector3();
  skyLightRatio = 1;
  cloudCover = 0;
  cloudTransmittance = 1 / (1 + 0.1125 * CLOUD_OPTICAL_DEPTH);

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
    this.deriveClouds(delta);
  };

  private deriveClouds(delta: number) {
    const { cloudCoverRatio, ambientWindSpeedInMetersPerSecond } = parameters;
    const cloudSpeed =
      ambientWindSpeedInMetersPerSecond * parameters.cloudSpeedRatio;
    this.uCloudTravel.value.addScaledVector(
      this.wind.uDirection.value,
      cloudSpeed * delta,
    );
    this.uCloudHeight.value = parameters.cloudHeightInMeters;
    this.uCloudFieldSize.value = parameters.cloudFieldSizeInMeters;
    this.cloudCover = cloudCoverRatio;

    const lastIndex = NOISE_ATLAS_G_MIP3_QUANTILES.length - 1;
    const quantilePosition = (1 - cloudCoverRatio) * lastIndex;
    const lowerIndex = Math.floor(quantilePosition);
    const upperIndex = Math.min(lowerIndex + 1, lastIndex);
    this.uCloudThreshold.value = MathUtils.lerp(
      NOISE_ATLAS_G_MIP3_QUANTILES[lowerIndex],
      NOISE_ATLAS_G_MIP3_QUANTILES[upperIndex],
      quantilePosition - lowerIndex,
    );
  }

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

    const clouds = folder.addFolder({ title: "Clouds" });
    clouds.addBinding(parameters, "cloudCoverRatio", {
      label: "Cover",
      min: 0,
      max: 1,
      step: 0.01,
    });
    clouds.addBinding(parameters, "cloudHeightInMeters", {
      label: "Height",
      min: 50,
      max: 2000,
      step: 10,
    });
    clouds.addBinding(parameters, "cloudFieldSizeInMeters", {
      label: "Field size",
      min: 50,
      max: 3000,
      step: 10,
    });
    clouds.addBinding(parameters, "cloudSpeedRatio", {
      label: "Speed ratio",
      min: 0,
      max: 10,
      step: 0.1,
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
