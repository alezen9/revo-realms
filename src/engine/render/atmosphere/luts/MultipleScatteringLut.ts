import {
  float,
  Fn,
  instanceIndex,
  Loop,
  select,
  texture,
  textureStore,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { createLut } from "./createLut";
import {
  altitudeAlongPath,
  ATMOSPHERE_HEIGHT,
  GROUND_RADIUS,
  groundHorizon,
  pathDistance,
  sampleExtinction,
  sampleScattering,
  segmentIntegral,
} from "./atmosphereMedium";
import { sampleTransmittance } from "./TransmittanceLut";

const SIZE = 32;
const DIRECTION_COUNT = 8;
const INTEGRATION_STEPS = 12;
const GOLDEN_ANGLE = 2.39996323;
const ISOTROPIC_PHASE = 1 / (4 * Math.PI);
const GROUND_ALBEDO = vec3(0.21, 0.19, 0.16);

const lut = createLut("Atmosphere multiple scattering", SIZE, SIZE);

const fillTexel = Fn(() => {
  const texel = uvec2(instanceIndex.mod(SIZE), instanceIndex.div(SIZE));
  const uv = vec2(texel).div(SIZE - 1);
  const height = uv.y.mul(uv.y).mul(ATMOSPHERE_HEIGHT);
  const solarShare = uv.x.mul(2).sub(1);
  const sunY = solarShare.mul(solarShare.abs());
  const sunX = float(1).sub(sunY.mul(sunY)).max(0).sqrt();
  const initialSunDot = height.add(GROUND_RADIUS).mul(sunY);
  const firstOrder = vec3(0).toVar();
  const scatteringRatio = vec3(0).toVar();
  const horizon = groundHorizon(height);

  Loop(DIRECTION_COUNT, ({ i }) => {
    const directionIndex = float(i);
    const viewY = directionIndex
      .add(0.5)
      .mul(2 / DIRECTION_COUNT)
      .sub(1)
      .toVar();
    const viewX = float(1)
      .sub(viewY.mul(viewY))
      .sqrt()
      .mul(directionIndex.mul(GOLDEN_ANGLE).cos());
    const viewSunDot = viewX.mul(sunX).add(viewY.mul(sunY)).toVar();
    const path = pathDistance(height, viewY).toVar();
    const throughput = vec3(1).toVar();
    const start = float(0).toVar();

    Loop(INTEGRATION_STEPS, ({ i: j }) => {
      const fraction = float(j).add(1).div(INTEGRATION_STEPS);
      const end = path.mul(fraction.mul(fraction));
      const middle = start.add(end).mul(0.5);
      const altitude = altitudeAlongPath(height, viewY, middle);
      const localSunY = initialSunDot
        .add(viewSunDot.mul(middle))
        .div(altitude.add(GROUND_RADIUS));
      const scattering = sampleScattering(altitude).toVar();
      const extinction = sampleExtinction(altitude, scattering).toVar();
      const segmentLength = end.sub(start);
      const transmittance = extinction
        .mul(segmentLength)
        .negate()
        .exp()
        .toVar();
      const contribution = throughput
        .mul(segmentIntegral(extinction, transmittance, segmentLength))
        .mul(scattering.rgb.add(scattering.a));
      firstOrder.addAssign(
        contribution
          .mul(sampleTransmittance(altitude, localSunY))
          .mul(ISOTROPIC_PHASE),
      );
      scatteringRatio.addAssign(contribution);
      throughput.mulAssign(transmittance);
      start.assign(end);
    });

    const groundSunY = initialSunDot
      .add(viewSunDot.mul(path))
      .div(GROUND_RADIUS)
      .max(0);
    const bounce = throughput
      .mul(sampleTransmittance(float(0), groundSunY))
      .mul(GROUND_ALBEDO)
      .mul(groundSunY.div(Math.PI));
    firstOrder.addAssign(select(viewY.lessThan(horizon), bounce, vec3(0)));
  });

  // sum the geometric series of isotropic higher orders.
  const retained = scatteringRatio.div(DIRECTION_COUNT).min(0.85);
  const radiance = firstOrder.div(DIRECTION_COUNT).div(vec3(1).sub(retained));
  textureStore(lut, texel, vec4(radiance, 1));
});

export const fillMultipleScattering = fillTexel()
  .compute(SIZE * SIZE)
  .setName("Atmosphere multiple scattering");

export const sampleMultipleScattering = Fn<
  [altitude: Node<"float">, sunCosine: Node<"float">],
  Node<"vec3">
>(([altitude, sunCosine]) => {
  const heightShare = altitude.div(ATMOSPHERE_HEIGHT).clamp(0, 1).sqrt();
  const sunShare = sunCosine
    .abs()
    .clamp(0, 1)
    .sqrt()
    .mul(sunCosine.sign())
    .mul(0.5)
    .add(0.5);
  const uv = vec2(sunShare, heightShare)
    .mul(SIZE - 1)
    .add(0.5)
    .div(SIZE);
  return texture(lut).sample(uv).level(float(0)).rgb;
});
