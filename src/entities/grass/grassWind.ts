import {
  Fn,
  TWO_PI,
  mix,
  mx_noise_float,
  sin,
  smoothstep,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { wind } from "../../systems";
import { uniforms } from "./grassConfig";

export const computeGust = Fn<[clumpXZ: Node<"vec2">], Node<"float">>(
  ([clumpXZ]) => {
    const gustPosition = clumpXZ
      .sub(uniforms.uGustTravel)
      .div(uniforms.uGustSize);
    const gustNoise = mx_noise_float(gustPosition).mul(0.5).add(0.5);
    const gustShape = smoothstep(0.25, 0.75, gustNoise);
    return mix(1, gustShape, uniforms.uGustContrast);
  },
);

export const computeWindPush = Fn<
  [
    bladeXZ: Node<"vec2">,
    gust: Node<"float">,
    windResponse: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([bladeXZ, gust, windResponse, bladeSeed]) => {
  const windDirection = wind.uDirection;
  const crossDirection = vec2(windDirection.y.negate(), windDirection.x);
  const downwindDistance = bladeXZ.dot(windDirection);
  const crossDistance = bladeXZ.dot(crossDirection);
  const bladeLag = bladeSeed.mul(TWO_PI);
  const bladePace = mix(0.8, 1.2, bladeSeed);

  const swellPhase = downwindDistance
    .mul(0.3)
    .sub(uniforms.uAmbientPhase.mul(bladePace))
    .add(bladeLag);
  const ripplePhase = downwindDistance
    .mul(0.8)
    .add(crossDistance.mul(0.5))
    .sub(uniforms.uAmbientPhase.mul(1.7))
    .add(bladeLag.mul(2));
  const crossPhase = swellPhase.mul(0.6).add(crossDistance.mul(0.2));

  const downwindSway = sin(swellPhase).mul(0.4).add(sin(ripplePhase).mul(0.2));
  const crossSway = sin(crossPhase).mul(0.6);
  const swayEnvelope = mix(0.35, 1, gust);
  const ambientPush = windDirection
    .mul(downwindSway)
    .add(crossDirection.mul(crossSway))
    .mul(uniforms.uAmbientAmount)
    .mul(swayEnvelope);

  const bladeStrength = mix(0.7, 1.3, bladeSeed);
  const directionalAmount = uniforms.uDirectionalStrength
    .mul(wind.uIntensityDirectional)
    .mul(gust)
    .mul(bladeStrength);
  const directionalPush = windDirection.mul(directionalAmount);

  return ambientPush.add(directionalPush).mul(windResponse);
});
