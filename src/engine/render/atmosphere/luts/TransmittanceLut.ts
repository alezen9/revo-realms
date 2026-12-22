import {
  float,
  Fn,
  instanceIndex,
  Loop,
  mix,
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
  groundVisibility,
  sampleExtinction,
  sampleScattering,
  topDistance,
  TOP_RADIUS,
} from "./atmosphereMedium";

const WIDTH = 256;
const HEIGHT = 64;
const INTEGRATION_STEPS = 32;
const HORIZON_DISTANCE = Math.sqrt(TOP_RADIUS ** 2 - GROUND_RADIUS ** 2);

const lut = createLut("Atmosphere transmittance", WIDTH, HEIGHT);

const fillTexel = Fn(() => {
  const texel = uvec2(instanceIndex.mod(WIDTH), instanceIndex.div(WIDTH));
  const pathShare = float(texel.x).div(WIDTH - 1);
  const altitudeShare = float(texel.y).div(HEIGHT - 1);
  const horizon = altitudeShare.mul(HORIZON_DISTANCE);
  const heightProduct = horizon.mul(horizon);
  const radius = heightProduct.add(GROUND_RADIUS ** 2).sqrt();
  const altitude = heightProduct.div(radius.add(GROUND_RADIUS));
  const minDistance = float(ATMOSPHERE_HEIGHT).sub(altitude);
  const maxDistance = horizon.add(HORIZON_DISTANCE);
  const path = mix(minDistance, maxDistance, pathShare);
  const cosine = float(HORIZON_DISTANCE ** 2)
    .sub(heightProduct)
    .sub(path.mul(path))
    .div(radius.mul(path.max(1e-4)).mul(2))
    .clamp(-1, 1);
  const opticalDepth = vec3(0).toVar();
  const start = float(0).toVar();

  Loop(INTEGRATION_STEPS, ({ i }) => {
    const fraction = float(i).add(1).div(INTEGRATION_STEPS);
    const end = path.mul(fraction.mul(fraction));
    const altitudeAtSample = altitudeAlongPath(
      altitude,
      cosine,
      start.add(end).mul(0.5),
    );
    opticalDepth.addAssign(
      sampleExtinction(
        altitudeAtSample,
        sampleScattering(altitudeAtSample),
      ).mul(end.sub(start)),
    );
    start.assign(end);
  });

  textureStore(lut, texel, vec4(opticalDepth.negate().exp(), 1));
});

export const fillTransmittance = fillTexel()
  .compute(WIDTH * HEIGHT)
  .setName("Atmosphere transmittance");

export const sampleTransmittance = Fn<
  [altitude: Node<"float">, cosine: Node<"float">],
  Node<"vec3">
>(([altitude, cosine]) => {
  const height = altitude.clamp(0, ATMOSPHERE_HEIGHT);
  const horizon = height.mul(height.add(2 * GROUND_RADIUS)).sqrt();
  const distance = topDistance(height, cosine.max(groundHorizon(height)));
  const minDistance = float(ATMOSPHERE_HEIGHT).sub(height);
  const maxDistance = horizon.add(HORIZON_DISTANCE);
  const pathShare = distance.sub(minDistance).div(maxDistance.sub(minDistance));
  const heightShare = horizon.div(HORIZON_DISTANCE);
  const uv = vec2(
    pathShare
      .clamp(0, 1)
      .mul(WIDTH - 1)
      .add(0.5)
      .div(WIDTH),
    heightShare
      .clamp(0, 1)
      .mul(HEIGHT - 1)
      .add(0.5)
      .div(HEIGHT),
  );
  return texture(lut)
    .sample(uv)
    .level(float(0))
    .rgb.mul(groundVisibility(height, cosine));
});
