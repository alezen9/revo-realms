import {
  exp,
  float,
  Fn,
  instanceIndex,
  Loop,
  mix,
  smoothstep,
  texture,
  textureStore,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  AIR_HEIGHT,
  getAltitudeAlongRay,
  getExtinction,
  getHorizon,
  getRayLength,
} from "./atmosphereMedium";
import { createLut } from "./createLut";

const WIDTH = 256;
const HEIGHT = 64;
const STEPS = 32;
const SUN_FADE = 0.002;

const lut = createLut("Atmosphere transmittance", WIDTH, HEIGHT);

const fillTexel = Fn(() => {
  const texel = uvec2(instanceIndex.mod(WIDTH), instanceIndex.div(WIDTH));
  const uv = vec2(texel).add(0.5).div(vec2(WIDTH, HEIGHT));
  const altitude = uv.y.mul(uv.y).mul(AIR_HEIGHT).toVar();
  const rayY = mix(getHorizon(altitude), 1, uv.x.mul(uv.x)).toVar();
  const rayLength = getRayLength(altitude, rayY).toVar();
  const opticalDepth = vec3(0).toVar();

  Loop(STEPS, ({ i }) => {
    const share = float(i).add(0.5).div(STEPS);
    const distance = share.mul(share).mul(rayLength);
    const stepLength = share.mul(rayLength).mul(2 / STEPS);
    const stepAltitude = getAltitudeAlongRay(altitude, rayY, distance);
    const stepDepth = getExtinction(stepAltitude).mul(stepLength);
    opticalDepth.addAssign(stepDepth);
  });

  textureStore(lut, texel, vec4(exp(opticalDepth.negate()), 1));
});

export const fillTransmittance = fillTexel()
  .compute(WIDTH * HEIGHT)
  .setName("Atmosphere transmittance");

// share of the sunlight that reaches this altitude
export const sampleTransmittance = Fn<
  [altitude: Node<"float">, sunY: Node<"float">],
  Node<"vec3">
>(([altitude, sunY]) => {
  const horizon = getHorizon(altitude).toVar();
  const aboveHorizon = sunY.sub(horizon).toVar();
  const sunShare = aboveHorizon.div(float(1).sub(horizon)).max(0).sqrt();
  const altitudeShare = altitude.div(AIR_HEIGHT).sqrt();
  const uv = vec2(sunShare, altitudeShare);
  const transmittance = texture(lut).sample(uv).level(float(0)).rgb;
  const sunVisibility = smoothstep(-SUN_FADE, SUN_FADE, aboveHorizon);
  return transmittance.mul(sunVisibility);
});
