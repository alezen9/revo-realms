import { Fn, mix } from "three/tsl";
import type { Node } from "three/webgpu";
import { uniforms } from "../grassConfig";

export const computeWindPush = Fn<
  [
    windVelocity: Node<"vec2">,
    windResponse: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([windVelocity, windResponse, bladeSeed]) => {
  const bladeStrength = mix(0.7, 1.3, bladeSeed);
  const windSpeed = windVelocity.length();
  const drag = windVelocity.mul(windSpeed).mul(uniforms.uWindDrag);
  return drag.mul(bladeStrength).mul(windResponse);
});
