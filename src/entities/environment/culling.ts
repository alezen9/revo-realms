import { Fn } from "three/tsl";
import type { Node } from "three/webgpu";
import { stage } from "../../systems";
import { computeSphereFrustumVisibility } from "../../shaders/frustum";

const CULL_PADDING = 0.5;

export const isEnvironmentSphereVisible = Fn<
  [center: Node<"vec3">, radius: Node<"float">],
  Node<"float">
>(([center, radius]) =>
  computeSphereFrustumVisibility(
    center,
    radius.add(CULL_PADDING),
    stage.uFrustumPlanes,
  ),
);
