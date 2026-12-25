import { Fn, step, vec4 } from "three/tsl";
import type { Node, UniformArrayNode } from "three/webgpu";

type SphereFrustumVisibilityArgs = [
  center: Node<"vec3">,
  radius: Node<"float">,
  planes: UniformArrayNode<"vec4">,
];

export const computeSphereFrustumVisibility = Fn<
  SphereFrustumVisibilityArgs,
  Node<"float">
>(([center, radius, planes]) => {
  const position = vec4(center, 1);
  const minDistance = radius.negate();

  const isInsideRight = step(minDistance, planes.element(0).dot(position));
  const isInsideLeft = step(minDistance, planes.element(1).dot(position));
  const isInsideBottom = step(minDistance, planes.element(2).dot(position));
  const isInsideTop = step(minDistance, planes.element(3).dot(position));
  const isInsideFar = step(minDistance, planes.element(4).dot(position));
  const isInsideNear = step(minDistance, planes.element(5).dot(position));

  return isInsideRight
    .mul(isInsideLeft)
    .mul(isInsideBottom)
    .mul(isInsideTop)
    .mul(isInsideFar)
    .mul(isInsideNear);
});
