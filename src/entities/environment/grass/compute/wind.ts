import { Fn, mix, sin, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { uniforms } from "../grassConfig";

export const computeAmbientPush = Fn<
  [clumpXZ: Node<"vec2">, gust: Node<"float">],
  Node<"vec2">
>(([clumpXZ, gust]) => {
  // fixed world-space waves keep their phase when navigation wind changes direction
  const phase = uniforms.uAmbientPhase;
  const swellPhase = clumpXZ.dot(vec2(0.08, -0.42)).sub(phase);
  const ripplePhase = clumpXZ.dot(vec2(0.26, -0.24)).sub(phase.mul(0.71));
  const ripple = sin(ripplePhase);
  const swell = sin(swellPhase.add(ripple.mul(0.45)));
  return vec2(ripple.mul(0.264), swell.mul(-0.6))
    .mul(uniforms.uAmbientAmount)
    .mul(mix(0.45, 0.9, gust));
});

export const computeWindPush = Fn<
  [
    ambientPush: Node<"vec2">,
    gust: Node<"float">,
    windResponse: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([ambientPush, gust, windResponse, bladeSeed]) => {
  const bladeStrength = mix(0.7, 1.3, bladeSeed);
  const directionalAmount = uniforms.uDirectionalStrength
    .mul(gust)
    .mul(bladeStrength);
  const directionalWind = uniforms.uDirectionalWind;
  const crossWind = vec2(directionalWind.y.negate(), directionalWind.x);
  const gustWind = directionalWind.add(crossWind.mul(gust.sub(0.5).mul(0.3)));
  const directionalPush = gustWind.mul(directionalAmount);

  return ambientPush.add(directionalPush).mul(windResponse);
});
