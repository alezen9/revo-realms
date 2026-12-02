import {
  abs,
  acos,
  exp,
  float,
  Fn,
  select,
  sign,
  sqrt,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { config, uniforms } from "./atmosphereConfig";

const {
  GROUND_RADIUS_IN_KILOMETERS: GROUND_RADIUS,
  TOP_RADIUS_IN_KILOMETERS: TOP_RADIUS,
  RAYLEIGH_SCATTERING_PER_KILOMETER,
  RAYLEIGH_SCALE_HEIGHT_IN_KILOMETERS,
  MIE_SCATTERING_PER_KILOMETER,
  MIE_ABSORPTION_PER_KILOMETER,
  MIE_SCALE_HEIGHT_IN_KILOMETERS,
  MIE_ASYMMETRY,
  OZONE_ABSORPTION_PER_KILOMETER,
  OZONE_CENTER_IN_KILOMETERS,
  OZONE_HALF_WIDTH_IN_KILOMETERS,
  TRANSMITTANCE_WIDTH,
  TRANSMITTANCE_HEIGHT,
  MULTI_SCATTERING_SIZE,
} = config;
const RAYLEIGH_SCATTERING = vec3(RAYLEIGH_SCATTERING_PER_KILOMETER);
const OZONE_ABSORPTION = vec3(OZONE_ABSORPTION_PER_KILOMETER);
const TOP_RADIUS_SQUARED = TOP_RADIUS * TOP_RADIUS;
const GROUND_RADIUS_SQUARED = GROUND_RADIUS * GROUND_RADIUS;
const HORIZON_DISTANCE = Math.sqrt(TOP_RADIUS_SQUARED - GROUND_RADIUS_SQUARED);
const ATMOSPHERE_THICKNESS = TOP_RADIUS - GROUND_RADIUS;
const MIE_ASYMMETRY_SQUARED = MIE_ASYMMETRY * MIE_ASYMMETRY;
const CORNETTE_SHANKS_SCALE =
  (3 / (8 * Math.PI)) *
  ((1 - MIE_ASYMMETRY_SQUARED) / (2 + MIE_ASYMMETRY_SQUARED));
const RAYLEIGH_PHASE_SCALE = 3 / (16 * Math.PI);
const HALF_PI = Math.PI / 2;

export const computeRayleighScattering = Fn<
  [radius: Node<"float">],
  Node<"vec3">
>(([radius]) => {
  const altitude = radius.sub(GROUND_RADIUS);
  const densityExponent = altitude.div(RAYLEIGH_SCALE_HEIGHT_IN_KILOMETERS);
  const density = exp(densityExponent.negate());
  return RAYLEIGH_SCATTERING.mul(density).mul(uniforms.uRayleighScale);
});

export const computeMieScattering = Fn<[radius: Node<"float">], Node<"float">>(
  ([radius]) => {
    const density = computeMieDensity(radius);
    return density.mul(MIE_SCATTERING_PER_KILOMETER);
  },
);

export const computeExtinction = Fn<[radius: Node<"float">], Node<"vec3">>(
  ([radius]) => {
    const altitude = radius.sub(GROUND_RADIUS);
    const rayleigh = computeRayleighScattering(radius);
    const mieDensity = computeMieDensity(radius);
    const mieExtinctionPerKilometer =
      MIE_SCATTERING_PER_KILOMETER + MIE_ABSORPTION_PER_KILOMETER;
    const mie = mieDensity.mul(mieExtinctionPerKilometer);
    const ozoneOffset = abs(altitude.sub(OZONE_CENTER_IN_KILOMETERS));
    const ozoneShare = ozoneOffset.div(OZONE_HALF_WIDTH_IN_KILOMETERS);
    const ozoneDensity = float(1).sub(ozoneShare).max(0);
    const ozone = OZONE_ABSORPTION.mul(ozoneDensity);
    return rayleigh.add(mie).add(ozone);
  },
);

export const computeRayleighPhase = Fn<
  [cosTheta: Node<"float">],
  Node<"float">
>(([cosTheta]) => {
  const cosThetaSquared = cosTheta.mul(cosTheta);
  return cosThetaSquared.add(1).mul(RAYLEIGH_PHASE_SCALE);
});

export const computeMiePhase = Fn<[cosTheta: Node<"float">], Node<"float">>(
  ([cosTheta]) => {
    const cosThetaSquared = cosTheta.mul(cosTheta);
    const numerator = cosThetaSquared.add(1);
    const asymmetryTerm = cosTheta.mul(2 * MIE_ASYMMETRY);
    const base = float(1 + MIE_ASYMMETRY_SQUARED).sub(asymmetryTerm);
    const denominator = base.pow(1.5);
    return numerator.div(denominator).mul(CORNETTE_SHANKS_SCALE);
  },
);

export const computeDistanceToTop = Fn<
  [radius: Node<"float">, cosZenith: Node<"float">],
  Node<"float">
>(([radius, cosZenith]) => {
  const radiusSquared = radius.mul(radius);
  const cosZenithSquared = cosZenith.mul(cosZenith);
  const discriminant = radiusSquared
    .mul(cosZenithSquared.sub(1))
    .add(TOP_RADIUS_SQUARED);
  const root = sqrt(discriminant.max(0));
  return radius.mul(cosZenith).negate().add(root).max(0);
});

// negative when the ray misses the ground
export const computeDistanceToGround = Fn<
  [radius: Node<"float">, cosZenith: Node<"float">],
  Node<"float">
>(([radius, cosZenith]) => {
  const towardGround = radius.mul(cosZenith).negate();
  // factor the difference of squares to retain the height near the surface
  const radiusSquaredDifference = radius
    .sub(GROUND_RADIUS)
    .mul(radius.add(GROUND_RADIUS));
  const discriminant = towardGround
    .mul(towardGround)
    .sub(radiusSquaredDifference);
  const root = sqrt(discriminant.max(0));
  const distance = radiusSquaredDifference.div(towardGround.add(root));
  const isDescending = cosZenith.lessThan(0);
  const isHit = discriminant.greaterThanEqual(0).and(isDescending);
  return select(isHit, distance, float(-1));
});

export const computeRadiusAlongRay = Fn<
  [radius: Node<"float">, cosZenith: Node<"float">, distance: Node<"float">],
  Node<"float">
>(([radius, cosZenith, distance]) => {
  const distanceSquared = distance.mul(distance);
  const along = radius.mul(cosZenith).mul(distance).mul(2);
  const radiusSquared = radius.mul(radius);
  return sqrt(distanceSquared.add(along).add(radiusSquared));
});

export const computeCosZenithAlongRay = Fn<
  [
    radius: Node<"float">,
    cosZenith: Node<"float">,
    distance: Node<"float">,
    radiusAlong: Node<"float">,
  ],
  Node<"float">
>(([radius, cosZenith, distance, radiusAlong]) => {
  const start = radius.mul(cosZenith);
  return start.add(distance).div(radiusAlong).clamp(-1, 1);
});

export const computeSunCosZenithAlongRay = Fn<
  [
    radius: Node<"float">,
    sunCosZenith: Node<"float">,
    viewSunCos: Node<"float">,
    distance: Node<"float">,
    radiusAlong: Node<"float">,
  ],
  Node<"float">
>(([radius, sunCosZenith, viewSunCos, distance, radiusAlong]) => {
  const start = radius.mul(sunCosZenith);
  const travel = distance.mul(viewSunCos);
  return start.add(travel).div(radiusAlong).clamp(-1, 1);
});

export const computePlanetShadow = Fn<
  [radius: Node<"float">, sunCosZenith: Node<"float">],
  Node<"float">
>(([radius, sunCosZenith]) => {
  const groundShare = float(GROUND_RADIUS).div(radius);
  const groundShareSquared = groundShare.mul(groundShare);
  const horizonSin = sqrt(float(1).sub(groundShareSquared).max(0));
  const horizonCos = horizonSin.negate();
  return select(sunCosZenith.greaterThanEqual(horizonCos), float(1), float(0));
});

// bruneton and neyret's mapping, valid for rays that stay above the ground
export const computeTransmittanceUv = Fn<
  [radius: Node<"float">, cosZenith: Node<"float">],
  Node<"vec2">
>(([radius, cosZenith]) => {
  const radiusSquared = radius.mul(radius);
  const rho = sqrt(radiusSquared.sub(GROUND_RADIUS_SQUARED).max(0));
  const distance = computeDistanceToTop(radius, cosZenith);
  const minDistance = float(TOP_RADIUS).sub(radius);
  const maxDistance = rho.add(HORIZON_DISTANCE);
  const distanceRange = maxDistance.sub(minDistance);
  const distanceShare = distance.sub(minDistance).div(distanceRange);
  const heightShare = rho.div(HORIZON_DISTANCE);
  const u = toSubTexel(distanceShare, TRANSMITTANCE_WIDTH);
  const v = toSubTexel(heightShare, TRANSMITTANCE_HEIGHT);
  return vec2(u, v);
});

// x -> radius, y -> zenith cosine
export const computeTransmittanceRay = Fn<[uv: Node<"vec2">], Node<"vec2">>(
  ([uv]) => {
    const distanceShare = fromSubTexel(uv.x, TRANSMITTANCE_WIDTH);
    const heightShare = fromSubTexel(uv.y, TRANSMITTANCE_HEIGHT);
    const rho = heightShare.mul(HORIZON_DISTANCE);
    const rhoSquared = rho.mul(rho);
    const radius = sqrt(rhoSquared.add(GROUND_RADIUS_SQUARED));
    const minDistance = float(TOP_RADIUS).sub(radius);
    const maxDistance = rho.add(HORIZON_DISTANCE);
    const distanceRange = maxDistance.sub(minDistance);
    const distance = minDistance.add(distanceShare.mul(distanceRange));
    const safeDistance = distance.max(1e-4);
    const numerator = float(HORIZON_DISTANCE * HORIZON_DISTANCE)
      .sub(rhoSquared)
      .sub(distance.mul(distance));
    const denominator = radius.mul(safeDistance).mul(2);
    const cosZenith = numerator.div(denominator).clamp(-1, 1);
    return vec2(radius, cosZenith);
  },
);

export const computeMultiScatteringUv = Fn<
  [radius: Node<"float">, sunCosZenith: Node<"float">],
  Node<"vec2">
>(([radius, sunCosZenith]) => {
  const sunShare = sunCosZenith.mul(0.5).add(0.5);
  const altitude = radius.sub(GROUND_RADIUS);
  const heightShare = altitude.div(ATMOSPHERE_THICKNESS).clamp();
  const u = toSubTexel(sunShare, MULTI_SCATTERING_SIZE);
  const v = toSubTexel(heightShare, MULTI_SCATTERING_SIZE);
  return vec2(u, v);
});

// x -> radius, y -> sun zenith cosine
export const computeMultiScatteringPoint = Fn<[uv: Node<"vec2">], Node<"vec2">>(
  ([uv]) => {
    const sunShare = fromSubTexel(uv.x, MULTI_SCATTERING_SIZE);
    const heightShare = fromSubTexel(uv.y, MULTI_SCATTERING_SIZE);
    const sunCosZenith = sunShare.mul(2).sub(1);
    const altitude = heightShare.mul(ATMOSPHERE_THICKNESS);
    const radius = altitude.add(GROUND_RADIUS);
    return vec2(radius, sunCosZenith);
  },
);

export const computeHorizonDip = Fn<[radius: Node<"float">], Node<"float">>(
  ([radius]) => {
    const groundShare = float(GROUND_RADIUS).div(radius);
    return acos(groundShare.clamp(-1, 1));
  },
);

// latitude is measured from the horizon and squeezed so texels gather near it
export const computeSkyViewV = Fn<
  [elevation: Node<"float">, horizonDip: Node<"float">],
  Node<"float">
>(([elevation, horizonDip]) => {
  const latitude = elevation.add(horizonDip);
  const latitudeShare = abs(latitude).div(HALF_PI).clamp();
  const squeezed = sqrt(latitudeShare);
  return sign(latitude).mul(squeezed).mul(0.5).add(0.5);
});

export const computeSkyViewElevation = Fn<
  [v: Node<"float">, horizonDip: Node<"float">],
  Node<"float">
>(([v, horizonDip]) => {
  const centered = v.sub(0.5).mul(2);
  const latitude = sign(centered).mul(centered.mul(centered)).mul(HALF_PI);
  return latitude.sub(horizonDip);
});

const computeMieDensity = Fn<[radius: Node<"float">], Node<"float">>(
  ([radius]) => {
    const altitude = radius.sub(GROUND_RADIUS);
    const densityExponent = altitude.div(MIE_SCALE_HEIGHT_IN_KILOMETERS);
    const density = exp(densityExponent.negate());
    return density.mul(uniforms.uHazeGrowth).mul(uniforms.uMieScale);
  },
);

const toSubTexel = (share: Node<"float">, size: number) => {
  const halfTexel = 0.5 / size;
  const span = 1 - 1 / size;
  return share.mul(span).add(halfTexel);
};

const fromSubTexel = (uv: Node<"float">, size: number) => {
  const halfTexel = 0.5 / size;
  const span = 1 - 1 / size;
  return uv.sub(halfTexel).div(span).clamp();
};
