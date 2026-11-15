import { Fn, mix, smoothstep, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";

const BASE_HALF_WIDTH = 0.18;
const TIP_HALF_WIDTH = 0.42;

export const getPetalMask = Fn<[petalUv: Node<"vec2">], Node<"float">>(
  ([petalUv]) => {
    const halfWidth = mix(BASE_HALF_WIDTH, TIP_HALF_WIDTH, petalUv.y);
    const fromCenter = vec2(
      petalUv.x.sub(0.5).div(halfWidth),
      petalUv.y.sub(0.5).mul(2),
    );
    return smoothstep(0.85, 1, fromCenter.length()).oneMinus();
  },
);
