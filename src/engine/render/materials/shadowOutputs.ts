import { mrt, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

export const createShadowOutputs = (
  sun: Node<"vec3">,
  {
    fogTransmittance,
    softShadow,
  }: { fogTransmittance?: Node<"float">; softShadow?: Node<"float"> } = {},
) => {
  const foggedSun = fogTransmittance ? sun.mul(fogTransmittance) : sun;
  const directSun = vec4(foggedSun, 1);
  if (!softShadow) return mrt({ directSun });
  return mrt({ directSun, softShadow: vec4(softShadow) });
};
