import { mrt, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

export const createShadowOutputs = (sun: Node<"vec3">) =>
  mrt({ directSun: vec4(sun, 1) });
