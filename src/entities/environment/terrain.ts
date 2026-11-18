import { Fn, float, vec2 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";

export const sampleTerrainHeight = Fn<
  [heightmap: TextureNode, mapUv: Node<"vec2">],
  Node<"float">
>(([heightmap, mapUv]) => {
  const heightUv = vec2(mapUv.x, float(1).sub(mapUv.y));
  return heightmap.sample(heightUv).r;
});
