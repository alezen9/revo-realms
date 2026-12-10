import {
  float,
  Fn,
  mix,
  select,
  smoothstep,
  step,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

export const GROUND_RADIUS = 6360;
export const TOP_RADIUS = 6460;
export const ATMOSPHERE_HEIGHT = TOP_RADIUS - GROUND_RADIUS;
export const OBSERVER_ALTITUDE = 0.06;
export const SUN_ENERGY = 7.5;

const RAYLEIGH = vec3(0.005802, 0.013558, 0.0331);
const OZONE = vec3(0.00065, 0.001881, 0.000085);
const MIE_HEIGHT = 1.2;
const ISOTROPIC_PHASE = 1 / (4 * Math.PI);
const DIRECT_MIE_SCALE = 0.2;

export const mediumSettings = {
  ozone: uniform(2),
  mieScattering: uniform(0.019),
  mieAbsorption: uniform(0.0119),
  mieAnisotropy: uniform(0.58),
};

export const sampleScattering = Fn<[altitude: Node<"float">], Node<"vec4">>(
  ([altitude]) => {
    const height = altitude.max(0);
    const rayleigh = RAYLEIGH.mul(height.div(-8).exp());
    const mieDensity = height.div(-MIE_HEIGHT).exp();
    const mie = mieDensity.mul(mediumSettings.mieScattering);
    return vec4(rayleigh, mie);
  },
);

export const sampleExtinction = Fn<
  [altitude: Node<"float">, scattering: Node<"vec4">],
  Node<"vec3">
>(([altitude, scattering]) => {
  const height = altitude.max(0);
  const ozoneDensity = float(1).sub(height.sub(25).abs().div(15)).max(0);
  const ozone = OZONE.mul(ozoneDensity).mul(mediumSettings.ozone);
  const mieDensity = height.div(-MIE_HEIGHT).exp();
  const mieAbsorption = mieDensity.mul(mediumSettings.mieAbsorption);
  const mieExtinction = scattering.a.add(mieAbsorption);
  return scattering.rgb.add(mieExtinction).add(ozone);
});

export const topDistance = Fn<
  [altitude: Node<"float">, cosine: Node<"float">],
  Node<"float">
>(([altitude, cosine]) => {
  const radial = altitude.add(GROUND_RADIUS);
  const along = radial.mul(cosine);
  const heightProduct = float(ATMOSPHERE_HEIGHT)
    .sub(altitude)
    .mul(radial.add(TOP_RADIUS));
  const root = along.mul(along).add(heightProduct).max(0).sqrt();
  return select(
    cosine.greaterThan(0),
    heightProduct.div(root.add(along).max(1e-4)),
    root.sub(along),
  );
});

export const groundHorizon = Fn<[altitude: Node<"float">], Node<"float">>(
  ([altitude]) =>
    altitude
      .mul(altitude.add(2 * GROUND_RADIUS))
      .max(0)
      .sqrt()
      .div(altitude.add(GROUND_RADIUS))
      .negate(),
);

export const groundVisibility = Fn<
  [altitude: Node<"float">, cosine: Node<"float">],
  Node<"float">
>(([altitude, cosine]) =>
  smoothstep(-0.002, 0.002, cosine.sub(groundHorizon(altitude))),
);

export const pathDistance = Fn<
  [altitude: Node<"float">, cosine: Node<"float">],
  Node<"float">
>(([altitude, cosine]) => {
  const groundHeight = altitude.mul(altitude.add(2 * GROUND_RADIUS));
  const towardGround = altitude.add(GROUND_RADIUS).mul(cosine).negate();
  const root = towardGround.mul(towardGround).sub(groundHeight).max(0).sqrt();
  const groundDistance = groundHeight.div(towardGround.add(root).max(1e-4));
  return select(
    cosine.lessThan(groundHorizon(altitude)),
    groundDistance,
    topDistance(altitude, cosine),
  );
});

export const altitudeAlongPath = Fn<
  [altitude: Node<"float">, cosine: Node<"float">, distance: Node<"float">],
  Node<"float">
>(([altitude, cosine, distance]) => {
  const radial = altitude.add(GROUND_RADIUS);
  const heightProduct = altitude
    .mul(radial.add(GROUND_RADIUS))
    .add(distance.mul(distance.add(radial.mul(cosine).mul(2))));
  return heightProduct
    .div(
      heightProduct
        .add(GROUND_RADIUS ** 2)
        .sqrt()
        .add(GROUND_RADIUS),
    )
    .max(0);
});

export const rayleighPhase = Fn<[cosine: Node<"float">], Node<"float">>(
  ([cosine]) =>
    cosine
      .mul(cosine)
      .add(1)
      .mul(0.75 * ISOTROPIC_PHASE),
);

export const miePhase = Fn<[cosine: Node<"float">], Node<"float">>(
  ([cosine]) => {
    const anisotropy = mediumSettings.mieAnisotropy;
    const anisotropySquared = anisotropy.mul(anisotropy);
    const falloff = anisotropySquared
      .add(1)
      .sub(cosine.mul(anisotropy).mul(2))
      .pow(1.5);
    return float(1)
      .sub(anisotropySquared)
      .div(falloff)
      .mul(ISOTROPIC_PHASE * DIRECT_MIE_SCALE);
  },
);

export const segmentIntegral = Fn<
  [
    extinction: Node<"vec3">,
    transmittance: Node<"vec3">,
    distance: Node<"float">,
  ],
  Node<"vec3">
>(([extinction, transmittance, distance]) => {
  const opticalDepth = extinction.mul(distance);
  const integrated = vec3(1).sub(transmittance).div(extinction.max(1e-8));
  const thinSegment = vec3(1).sub(opticalDepth.mul(0.5)).mul(distance);
  return mix(thinSegment, integrated, step(vec3(1e-3), opticalDepth));
});
