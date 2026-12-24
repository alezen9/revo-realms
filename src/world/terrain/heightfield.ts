import {
  DataTexture,
  FloatType,
  LinearFilter,
  NoColorSpace,
  RedFormat,
} from "three/webgpu";
import { Fn, float, texture, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { realmConfig } from "../realmConfig";
import { assets } from "../../engine/assets/Assets";

const { HEIGHTMAP_GRID_SIZE } = realmConfig;

const createHeightfield = () => {
  const samples = new Float32Array(assets.resources.heightmapData.buffer);
  const texels = new Float32Array(samples.length);
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let z = 0; z < HEIGHTMAP_GRID_SIZE; z++) {
    const sourceZ = HEIGHTMAP_GRID_SIZE - 1 - z;
    for (let x = 0; x < HEIGHTMAP_GRID_SIZE; x++) {
      const height = samples[sourceZ + x * HEIGHTMAP_GRID_SIZE];
      texels[x + z * HEIGHTMAP_GRID_SIZE] = height;
      minHeight = Math.min(minHeight, height);
      maxHeight = Math.max(maxHeight, height);
    }
  }
  const heightmap = new DataTexture(
    texels,
    HEIGHTMAP_GRID_SIZE,
    HEIGHTMAP_GRID_SIZE,
    RedFormat,
    FloatType,
  );
  heightmap.name = "terrain.heightmap";
  heightmap.colorSpace = NoColorSpace;
  heightmap.magFilter = LinearFilter;
  heightmap.minFilter = LinearFilter;
  heightmap.generateMipmaps = false;
  heightmap.needsUpdate = true;

  return { samples, heightmap, minHeight, maxHeight };
};

export const heightfield = createHeightfield();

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
  return texture(heightfield.heightmap, heightUv).r;
});
