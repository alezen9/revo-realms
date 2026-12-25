import { Fn, float, step } from "three/tsl";
import type { Node, UniformArrayNode } from "three/webgpu";

type FloatNode = Node<"float">;

type SphereFrustumVisibilityArgs = [
  center: Node<"vec3">,
  radius: FloatNode,
  planes: UniformArrayNode<"vec4">,
];

export const computeSphereFrustumVisibility = Fn<
  SphereFrustumVisibilityArgs,
  FloatNode
>(([center, radius, planes]) => {
  let isVisible: FloatNode = float(1);
  for (let index = 0; index < 6; index++) {
    const plane = planes.element(index);
    const distance = plane.xyz.dot(center).add(plane.w);
    isVisible = isVisible.mul(step(radius.negate(), distance));
  }
  return isVisible;
});
