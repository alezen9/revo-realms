import { Fn, float, vec2 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { realmConfig } from "../realmConfig";

export const computeMapUvByPosition = Fn<
  [positionWorldXZ: Node<"vec2">],
  Node<"vec2">
>(([positionWorldXZ]) =>
  positionWorldXZ.add(realmConfig.HALF_MAP_SIZE).div(realmConfig.MAP_SIZE),
);

export const sampleTerrainHeight = Fn<
  [positionWorldXZ: Node<"vec2">, heightfield: TextureNode],
  Node<"float">
>(([positionWorldXZ, heightfield]) => {
  const mapUv = computeMapUvByPosition(positionWorldXZ);
  const heightUv = vec2(mapUv.x, float(1).sub(mapUv.y));
  return heightfield.sample(heightUv).r;
});
