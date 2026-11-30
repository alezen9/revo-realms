import { Fn, float, texture, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../systems";
import { realmConfig } from "../realmConfig";

export const computeMapUvByPosition = Fn<
  [positionWorldXZ: Node<"vec2">],
  Node<"vec2">
>(([positionWorldXZ]) =>
  positionWorldXZ.add(realmConfig.HALF_MAP_SIZE).div(realmConfig.MAP_SIZE),
);

export const sampleTerrainHeight = Fn<
  [positionWorldXZ: Node<"vec2">],
  Node<"float">
>(([positionWorldXZ]) => {
  const mapUv = computeMapUvByPosition(positionWorldXZ);
  const heightUv = vec2(mapUv.x, float(1).sub(mapUv.y));
  return texture(assets.resources.heightmap, heightUv).r;
});
