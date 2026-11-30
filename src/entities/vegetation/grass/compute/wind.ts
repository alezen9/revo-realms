import { Fn, mix } from "three/tsl";
import type { Node } from "three/webgpu";
import { environment } from "../../../../systems";
import { uniforms } from "../grassConfig";

export const computeWindVelocity = Fn<[windSample: Node<"vec4">], Node<"vec2">>(
  ([windSample]) => {
    const meanSpeed = environment.uWindVelocity.length();
    const variation = windSample.rg
      .mul(2)
      .sub(1)
      .mul(meanSpeed)
      .mul(environment.uWindVariation);
    return environment.uWindVelocity.add(variation);
  },
);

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
