import { mrt, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

export const createShadowOutputs = (
  sun: Node<"vec3">,
  { softShadow }: { softShadow?: Node<"float"> } = {},
) => {
  const directSun = vec4(sun, 1);
  if (!softShadow) return mrt({ directSun });
  return mrt({ directSun, softShadow: vec4(softShadow) });
};
