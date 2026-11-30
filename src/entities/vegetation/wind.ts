import { Vector2 } from "three";
import { Fn, mix, mx_noise_float, smoothstep, uniform } from "three/tsl";
import type { Node } from "three/webgpu";
import type { State } from "../../Game";
import { eventBus, wind } from "../../systems";

export const gustUniforms = {
  uGustTravelSpeed: uniform(7.5),
  uGustTravel: uniform(new Vector2(0, 0)),
  uGustSize: uniform(8),
  uGustContrast: uniform(1),
};

const updateGust = ({ delta }: State) => {
  gustUniforms.uGustTravel.value.addScaledVector(
    wind.uDirection.value,
    gustUniforms.uGustTravelSpeed.value * delta,
  );
};

export const startEnvironmentWind = () => {
  eventBus.on("engine-render-update", updateGust);
};

export const computeGust = Fn<[clumpXZ: Node<"vec2">], Node<"float">>(
  ([clumpXZ]) => {
    const gustPosition = clumpXZ
      .sub(gustUniforms.uGustTravel)
      .div(gustUniforms.uGustSize);
    const gustNoise = mx_noise_float(gustPosition).mul(0.5).add(0.5);
    const gustShape = smoothstep(0.3, 0.7, gustNoise);
    return mix(1, gustShape, gustUniforms.uGustContrast);
  },
);
