import { float, Fn, select, smoothstep, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

export const GROUND_RADIUS = 6360;
export const TOP_RADIUS = 6460;
export const ATMOSPHERE_HEIGHT = TOP_RADIUS - GROUND_RADIUS;
export const OBSERVER_ALTITUDE = 0.06;
export const SUN_ENERGY = 7.5;

const RAYLEIGH = vec3(0.005802, 0.013558, 0.0331);
const MIE_SCATTERING = 0.0052;
const MIE_ABSORPTION = 0.0044;
const OZONE = vec3(0.00065, 0.001881, 0.000085);
const ISOTROPIC_PHASE = 1 / (4 * Math.PI);

export const sampleScattering = Fn<[altitude: Node<"float">], Node<"vec4">>(
  ([altitude]) => {
    const height = altitude.max(0);
    const rayleigh = RAYLEIGH.mul(height.div(-8).exp());
    const mie = height.div(-1.2).exp().mul(MIE_SCATTERING);
    return vec4(rayleigh, mie);
  },
);

export const sampleExtinction = Fn<
  [altitude: Node<"float">, scattering: Node<"vec4">],
  Node<"vec3">
>(([altitude, scattering]) => {
  const ozone = OZONE.mul(
    float(1).sub(altitude.max(0).sub(25).abs().div(15)).max(0),
  );
  const mieExtinction = scattering.a.mul(1 + MIE_ABSORPTION / MIE_SCATTERING);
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
    const anisotropy = 0.72;
    const anisotropySquared = anisotropy ** 2;
    return float(1 - anisotropySquared)
      .div(
        float(1 + anisotropySquared)
          .sub(cosine.mul(2 * anisotropy))
          .pow(1.5),
      )
      .mul(ISOTROPIC_PHASE);
  },
);

export const segmentIntegral = Fn<
  [extinction: Node<"vec3">, transmittance: Node<"vec3">],
  Node<"vec3">
>(([extinction, transmittance]) =>
  vec3(1).sub(transmittance).div(extinction.max(1e-8)),
);
