import { DataUtils, Vector3 } from "three";
import { config } from "./atmosphereConfig";

const {
  GROUND_RADIUS_IN_KILOMETERS: GROUND_RADIUS,
  TOP_RADIUS_IN_KILOMETERS: TOP_RADIUS,
  RAYLEIGH_SCATTERING_PER_KILOMETER,
  RAYLEIGH_SCALE_HEIGHT_IN_KILOMETERS,
  MIE_SCATTERING_PER_KILOMETER,
  MIE_ABSORPTION_PER_KILOMETER,
  MIE_SCALE_HEIGHT_IN_KILOMETERS,
  OZONE_ABSORPTION_PER_KILOMETER,
  OZONE_CENTER_IN_KILOMETERS,
  OZONE_HALF_WIDTH_IN_KILOMETERS,
  TRANSMITTANCE_STEPS,
} = config;
const MIE_EXTINCTION_PER_KILOMETER =
  MIE_SCATTERING_PER_KILOMETER + MIE_ABSORPTION_PER_KILOMETER;
const CHANNELS = 4;

export type MediumScales = {
  rayleigh: number;
  mie: number;
};

export type SkyLight = {
  zenithIrradiance: Vector3;
};

const opticalDepth = new Vector3();
const extinction = new Vector3();

export const computeSunTransmittance = (
  radius: number,
  cosZenith: number,
  scales: MediumScales,
  target: Vector3,
) => {
  const groundShare = GROUND_RADIUS / radius;
  const horizonCos = -Math.sqrt(Math.max(1 - groundShare * groundShare, 0));
  if (cosZenith < horizonCos) return target.setScalar(0);

  const discriminant =
    radius * radius * (cosZenith * cosZenith - 1) + TOP_RADIUS * TOP_RADIUS;
  const distance = -radius * cosZenith + Math.sqrt(Math.max(discriminant, 0));
  const stepLength = distance / TRANSMITTANCE_STEPS;
  opticalDepth.setScalar(0);
  for (let step = 0; step < TRANSMITTANCE_STEPS; step++) {
    const sampleDistance = (step + 0.5) * stepLength;
    const sampleRadius = Math.sqrt(
      sampleDistance * sampleDistance +
        2 * radius * cosZenith * sampleDistance +
        radius * radius,
    );
    computeExtinction(sampleRadius, scales, extinction);
    opticalDepth.addScaledVector(extinction, stepLength);
  }
  return target.set(
    Math.exp(-opticalDepth.x),
    Math.exp(-opticalDepth.y),
    Math.exp(-opticalDepth.z),
  );
};

// pixels are the half float sky view texture, rows from below the horizon upward
export const integrateSkyLight = (
  pixels: Uint16Array,
  width: number,
  height: number,
  horizonDip: number,
  target: SkyLight,
) => {
  const { zenithIrradiance } = target;
  zenithIrradiance.setScalar(0);
  const azimuthStep = Math.PI / width;
  for (let row = 0; row < height; row++) {
    const v = (row + 0.5) / height;
    const centered = (v - 0.5) * 2;
    const latitude = Math.sign(centered) * centered * centered * (Math.PI / 2);
    const elevation = latitude - horizonDip;
    if (elevation <= 0) continue;

    const latitudeStep = (2 * Math.PI * Math.abs(centered)) / height;
    const cosElevation = Math.cos(elevation);
    const sinElevation = Math.sin(elevation);
    // the texture holds one half of the sky, mirrored across the sun's plane
    const solidAngle = 2 * cosElevation * latitudeStep * azimuthStep;
    for (let column = 0; column < width; column++) {
      const index = (row * width + column) * CHANNELS;
      const red = DataUtils.fromHalfFloat(pixels[index]);
      const green = DataUtils.fromHalfFloat(pixels[index + 1]);
      const blue = DataUtils.fromHalfFloat(pixels[index + 2]);
      const cosineWeight = sinElevation * solidAngle;
      zenithIrradiance.x += red * cosineWeight;
      zenithIrradiance.y += green * cosineWeight;
      zenithIrradiance.z += blue * cosineWeight;
    }
  }
};

const computeExtinction = (
  radius: number,
  scales: MediumScales,
  target: Vector3,
) => {
  const altitude = radius - GROUND_RADIUS;
  const rayleighDensity =
    Math.exp(-altitude / RAYLEIGH_SCALE_HEIGHT_IN_KILOMETERS) * scales.rayleigh;
  const mieDensity =
    Math.exp(-altitude / MIE_SCALE_HEIGHT_IN_KILOMETERS) * scales.mie;
  const ozoneOffset = Math.abs(altitude - OZONE_CENTER_IN_KILOMETERS);
  const ozoneDensity = Math.max(
    0,
    1 - ozoneOffset / OZONE_HALF_WIDTH_IN_KILOMETERS,
  );
  const mieExtinction = mieDensity * MIE_EXTINCTION_PER_KILOMETER;
  return target
    .copy(RAYLEIGH_SCATTERING_PER_KILOMETER)
    .multiplyScalar(rayleighDensity)
    .addScalar(mieExtinction)
    .addScaledVector(OZONE_ABSORPTION_PER_KILOMETER, ozoneDensity);
};
