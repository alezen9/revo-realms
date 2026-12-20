import { Vector2 } from "three";
import { Fn, mix, smoothstep, uniform } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { weatherSystem } from "./weather/WeatherSystem";

const GUST_CELLS_PER_NOISE_TILE = 8;

export const gustUniforms = {
  uGustTravelSpeed: uniform(7.5),
  uGustTravel: uniform(new Vector2(0, 0)),
  uGustSize: uniform(8),
  uGustContrast: uniform(1),
};

export const advanceGusts = (delta: number) => {
  gustUniforms.uGustTravel.value.addScaledVector(
    weatherSystem.uBlowDirection.value,
    gustUniforms.uGustTravelSpeed.value * delta,
  );
};

export const computeGust = Fn<
  [positionXZ: Node<"vec2">, noise: TextureNode],
  Node<"float">
>(([positionXZ, noise]) => {
  const gustUv = positionXZ
    .sub(gustUniforms.uGustTravel)
    .div(gustUniforms.uGustSize.mul(GUST_CELLS_PER_NOISE_TILE));
  const gustNoise = noise.sample(gustUv).g;
  const gustShape = smoothstep(0.36, 0.61, gustNoise);
  return mix(1, gustShape, gustUniforms.uGustContrast);
});
