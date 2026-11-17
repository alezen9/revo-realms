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
import { uniforms } from "../grassConfig";

export const computeGust = Fn<[clumpXZ: Node<"vec2">], Node<"float">>(
  ([clumpXZ]) => {
    const gustPosition = clumpXZ
      .sub(uniforms.uGustTravel)
      .div(uniforms.uGustSize);
    const gustNoise = mx_noise_float(gustPosition).mul(0.5).add(0.5);
    const gustShape = smoothstep(0.3, 0.7, gustNoise);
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
  // ambient phase must not rotate across the map when navigation changes wind.
  const downwindDistance = bladeXZ.y.negate();
  const crossDistance = bladeXZ.x;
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
  const ambientPush = vec2(crossSway, downwindSway.negate())
    .mul(uniforms.uAmbientAmount)
    .mul(swayEnvelope);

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
