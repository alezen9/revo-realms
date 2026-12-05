import { Fn } from "three/tsl";
import type { Node, UniformArrayNode } from "three/webgpu";
import { computeSphereFrustumVisibility } from "../../engine/render/shaderLibrary/frustum";

const CULL_PADDING = 0.5;

export const isEnvironmentSphereVisible = Fn<
  [
    center: Node<"vec3">,
    radius: Node<"float">,
    planes: UniformArrayNode<"vec4">,
  ],
  Node<"float">
>(([center, radius, planes]) =>
  computeSphereFrustumVisibility(center, radius.add(CULL_PADDING), planes),
);
