import { Fn, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";

const NOISE_ATLAS_RG_MEAN = vec2(0.711, 0.49);
const NOISE_ATLAS_RG_STANDARD_DEVIATION = vec2(0.169, 0.085);
const NOISE_ATLAS_RG_MAX_DEVIATIONS = 5.4;

export const computeWindFieldUv = Fn<
  [worldXZ: Node<"vec2">, travel: Node<"vec2">, fieldSize: Node<"float">],
  Node<"vec2">
>(([worldXZ, travel, fieldSize]) => worldXZ.sub(travel).div(fieldSize));

export const computeWindVelocity = Fn<
  [
    windSample: Node<"vec4">,
    meanVelocity: Node<"vec2">,
    variationRatio: Node<"float">,
  ],
  Node<"vec2">
>(([windSample, meanVelocity, variationRatio]) => {
  const meanSpeed = meanVelocity.length();
  const turbulence = windSample.rg
    .sub(NOISE_ATLAS_RG_MEAN)
    .div(NOISE_ATLAS_RG_STANDARD_DEVIATION);
  const variation = turbulence.mul(meanSpeed).mul(variationRatio);
  return meanVelocity.add(variation);
});

export const computeMaxWindSpeed = Fn<
  [meanVelocity: Node<"vec2">, variationRatio: Node<"float">],
  Node<"float">
>(([meanVelocity, variationRatio]) => {
  const meanSpeed = meanVelocity.length();
  const maxTurbulence = variationRatio.mul(NOISE_ATLAS_RG_MAX_DEVIATIONS);
  return meanSpeed.mul(maxTurbulence.add(1));
});
