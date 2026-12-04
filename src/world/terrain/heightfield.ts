import { Box3, Vector3 } from "three";
import {
  DataTexture,
  FloatType,
  LinearFilter,
  NoColorSpace,
  RedFormat,
} from "three/webgpu";
import { realmConfig } from "../realmConfig";

const { HEIGHTMAP_GRID_SIZE, OUTER_HALF_MAP_SIZE } = realmConfig;
const SHADOW_DEPTH_PADDING_BELOW_METERS = 8;
const SHADOW_DEPTH_PADDING_ABOVE_METERS = 64;

export const decodeHeightfield = (data: Uint8Array) => {
  const { buffer, byteOffset, byteLength } = data;
  const heightCount = HEIGHTMAP_GRID_SIZE ** 2;
  if (byteLength !== heightCount * Float32Array.BYTES_PER_ELEMENT)
    throw new Error(`Heightfield requires ${heightCount} float32 samples`);
  const samples = new Float32Array(buffer, byteOffset, heightCount);
  const texels = new Float32Array(heightCount);
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let z = 0; z < HEIGHTMAP_GRID_SIZE; z++) {
    const sourceZ = HEIGHTMAP_GRID_SIZE - 1 - z;
    for (let x = 0; x < HEIGHTMAP_GRID_SIZE; x++) {
      const height = samples[sourceZ + x * HEIGHTMAP_GRID_SIZE];
      if (!Number.isFinite(height))
        throw new Error("Non-finite terrain height");
      texels[x + z * HEIGHTMAP_GRID_SIZE] = height;
      minHeight = Math.min(minHeight, height);
      maxHeight = Math.max(maxHeight, height);
    }
  }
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

  const extent = OUTER_HALF_MAP_SIZE;
  const shadowBounds = new Box3(
    new Vector3(
      -extent,
      minHeight - SHADOW_DEPTH_PADDING_BELOW_METERS,
      -extent,
    ),
    new Vector3(extent, maxHeight + SHADOW_DEPTH_PADDING_ABOVE_METERS, extent),
  );
  return { samples, texture, minHeight, maxHeight, shadowBounds };
};
