import {
  Fn,
  If,
  float,
  hash,
  instanceIndex,
  max,
  mix,
  step,
  uint,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { config, uniforms } from "../grassConfig";
import { visibilityLayout } from "../grassData";

const {
  LOD_HYSTERESIS,
  LOD_DISTANCE_TRANSITION_METERS,
  LOD_THRESHOLD_VARIATION,
} = config;

export const selectClumpLod = Fn<
  [
    projectedPixels: Node<"float">,
    cameraOffsetXZ: Node<"vec2">,
    previousState: Node<"uint">,
  ],
  Node<"uint">
>(([projectedPixels, cameraOffsetXZ, previousState]) => {
  const previousLod = previousState
    .shiftRight(uint(visibilityLayout.lodShift))
    .bitAnd(uint(visibilityLayout.lodMask));
  const hasPreviousVisibility = previousState
    .bitAnd(uint(visibilityLayout.bladeMask))
    .greaterThan(0);
  const lodRoll = hash(instanceIndex.add(3571)).sub(0.5);
  const thresholdVariation = lodRoll.mul(LOD_THRESHOLD_VARIATION * 2).add(1);
  const highHysteresis = mix(
    1 + LOD_HYSTERESIS,
    1 - LOD_HYSTERESIS,
    float(previousLod.equal(0)),
  );
  const midHysteresis = mix(
    1 + LOD_HYSTERESIS,
    1 - LOD_HYSTERESIS,
    float(previousLod.lessThanEqual(1)),
  );
  const highThreshold = uniforms.uLod0PixelHeight
    .mul(thresholdVariation)
    .mul(mix(1, highHysteresis, float(hasPreviousVisibility)));
  const midThreshold = uniforms.uLod1PixelHeight
    .mul(thresholdVariation)
    .mul(mix(1, midHysteresis, float(hasPreviousVisibility)));
  const hasHighDetail = step(highThreshold, projectedPixels);
  const hasMidDetail = max(hasHighDetail, step(midThreshold, projectedPixels));
  const sizeLod = uint(2).sub(uint(hasHighDetail)).sub(uint(hasMidDetail));
  const distanceSquared = cameraOffsetXZ.dot(cameraOffsetXZ);
  const distanceOffset = lodRoll.mul(LOD_DISTANCE_TRANSITION_METERS);
  const nearRadius = uniforms.uLod0Radius.add(distanceOffset).max(0);
  const midRadius = uniforms.uLod1Radius.add(distanceOffset).max(0);
  const distanceLod = uint(
    step(nearRadius.mul(nearRadius), distanceSquared).add(
      step(midRadius.mul(midRadius), distanceSquared),
    ),
  );
  const lod = sizeLod.toVar();
  If(distanceLod.greaterThan(sizeLod), () => {
    lod.assign(distanceLod);
  });
  return lod;
});
