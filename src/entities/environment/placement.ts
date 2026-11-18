import { Fn, mod } from "three/tsl";
import type { Node } from "three/webgpu";

export const wrapEnvironmentOffset = Fn<
  [offset: Node<"vec2">, delta: Node<"vec2">, tileSize: Node<"float">],
  Node<"vec2">
>(([offset, delta, tileSize]) => {
  const halfSize = tileSize.mul(0.5);
  return mod(offset.sub(delta).add(halfSize), tileSize).sub(halfSize);
});
