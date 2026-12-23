import { exp, float, Fn, PI, select, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

// distances are in kilometers
export const GROUND_RADIUS = 6360;
const GROUND_CURVE = 2 / GROUND_RADIUS;
export const AIR_HEIGHT = 100;
export const OBSERVER_ALTITUDE = 0.06;
export const GROUND_ALBEDO = vec3(0.22, 0.2, 0.15);
const RAYLEIGH = vec3(0.005802, 0.013558, 0.0331);
const RAYLEIGH_HEIGHT = 8;
const MIE_HEIGHT = 1.2;
const OZONE = vec3(0.00065, 0.001881, 0.000085);
const OZONE_ALTITUDE = 25;
const OZONE_THICKNESS = 15;

export const uOzone = uniform(2);
export const uMieScattering = uniform(0.019);
export const uMieAbsorption = uniform(0.0119);
export const uMieAnisotropy = uniform(0.58);

// rgb -> light the air scatters
// a -> light the haze scatters
export const getScattering = Fn<[altitude: Node<"float">], Node<"vec4">>(
  ([altitude]) => {
    const air = RAYLEIGH.mul(exp(altitude.div(-RAYLEIGH_HEIGHT)));
    const haze = uMieScattering.mul(exp(altitude.div(-MIE_HEIGHT)));
    return vec4(air, haze);
  },
);

export const getExtinction = Fn<[altitude: Node<"float">], Node<"vec3">>(
  ([altitude]) => {
    const scattering = getScattering(altitude).toVar();
    const hazeAbsorption = uMieAbsorption.mul(exp(altitude.div(-MIE_HEIGHT)));
    const fromOzone = altitude.sub(OZONE_ALTITUDE).abs();
    const ozoneDensity = float(1).sub(fromOzone.div(OZONE_THICKNESS)).max(0);
    const ozoneAbsorption = OZONE.mul(ozoneDensity).mul(uOzone);
    return scattering.rgb
      .add(scattering.a)
      .add(hazeAbsorption)
      .add(ozoneAbsorption);
  },
);

export const getHorizon = Fn<[altitude: Node<"float">], Node<"float">>(
  ([altitude]) => altitude.mul(GROUND_CURVE).sqrt().negate(),
);

// ends at the ground or where the air ends
export const getRayLength = Fn<
  [altitude: Node<"float">, rayY: Node<"float">],
  Node<"float">
>(([altitude, rayY]) => {
  const rayYSquared = rayY.mul(rayY).toVar();
  const curve = float(1).sub(rayYSquared).mul(GROUND_CURVE).toVar();
  const airAbove = float(AIR_HEIGHT).sub(altitude).toVar();
  const spaceRoot = rayYSquared.add(curve.mul(airAbove)).sqrt();
  const groundRoot = rayYSquared.sub(curve.mul(altitude)).max(0).sqrt();
  const toSpace = airAbove.mul(2).div(spaceRoot.add(rayY));
  const toGround = altitude.mul(2).div(groundRoot.sub(rayY));
  return select(rayY.lessThan(getHorizon(altitude)), toGround, toSpace);
});

// a straight ray gains height because the ground curves away
export const getAltitudeAlongRay = Fn<
  [altitude: Node<"float">, rayY: Node<"float">, distance: Node<"float">],
  Node<"float">
>(([altitude, rayY, distance]) => {
  const flatShare = float(1).sub(rayY.mul(rayY));
  const curve = distance
    .mul(distance)
    .mul(flatShare)
    .mul(GROUND_CURVE / 4);
  return altitude.add(rayY.mul(distance)).add(curve).max(0);
});

export const getRayleighPhase = Fn<[cosTheta: Node<"float">], Node<"float">>(
  ([cosTheta]) => cosTheta.mul(cosTheta).add(1).mul(3).div(PI.mul(16)),
);

export const getMiePhase = Fn<
  [cosTheta: Node<"float">, anisotropy: Node<"float">],
  Node<"float">
>(([cosTheta, anisotropy]) => {
  const squared = anisotropy.mul(anisotropy).toVar();
  const falloff = squared.add(1).sub(cosTheta.mul(anisotropy).mul(2)).pow(1.5);
  return float(1).sub(squared).div(falloff.mul(PI).mul(4));
});
