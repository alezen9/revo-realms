import {
  DataTexture,
  FloatType,
  LinearFilter,
  MathUtils,
  NoColorSpace,
  RedFormat,
  type Vector3,
} from "three/webgpu";
import { Fn, float, vec2 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { realmConfig } from "../realmConfig";

const { HEIGHTMAP_GRID_SIZE, MAP_SIZE } = realmConfig;

export const decodeHeightfield = (data: Uint8Array) => {
  const { buffer, byteOffset, byteLength } = data;
  const heightCount = HEIGHTMAP_GRID_SIZE ** 2;
  const sampleSize = Float32Array.BYTES_PER_ELEMENT;
  if (byteLength !== heightCount * sampleSize || byteOffset % sampleSize !== 0)
    return null;
  const samples = new Float32Array(buffer, byteOffset, heightCount);
  const texels = new Float32Array(heightCount);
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
  if (!Number.isFinite(minHeight) || !Number.isFinite(maxHeight)) return null;
  const texture = new DataTexture(
    texels,
    HEIGHTMAP_GRID_SIZE,
    HEIGHTMAP_GRID_SIZE,
    RedFormat,
    FloatType,
  );
  texture.name = "terrain.heightmap";
  texture.colorSpace = NoColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return { samples, texture, minHeight, maxHeight };
};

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

export const getTerrainHeight = ({ x, z }: Vector3, samples: Float32Array) => {
  const cellCount = HEIGHTMAP_GRID_SIZE - 1;
  const gridX = MathUtils.clamp(x / MAP_SIZE + 0.5, 0, 1) * cellCount;
  const gridZ = MathUtils.clamp(z / MAP_SIZE + 0.5, 0, 1) * cellCount;
  const cellX = Math.min(Math.floor(gridX), cellCount - 1);
  const cellZ = Math.min(Math.floor(gridZ), cellCount - 1);

  const eastBlend = gridX - cellX;
  const southBlend = gridZ - cellZ;

  const westIndex = cellX * HEIGHTMAP_GRID_SIZE + cellZ;
  const eastIndex = westIndex + HEIGHTMAP_GRID_SIZE;
  const { lerp } = MathUtils;
  const north = lerp(samples[westIndex], samples[eastIndex], eastBlend);
  const south = lerp(samples[westIndex + 1], samples[eastIndex + 1], eastBlend);
  return lerp(north, south, southBlend);
};
