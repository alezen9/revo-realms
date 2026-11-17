import {
  float,
  floor,
  Fn,
  hash,
  instanceIndex,
  mix,
  mod,
  smoothstep,
  vec2,
  vec4,
} from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { computeMapUvByPosition } from "../../../../shaders/mapping";
import { config } from "../grassConfig";
import type { ClumpGrowthBuffer, ClumpRootBuffer } from "../grassData";

const { TILE_SIZE, CLUMPS_PER_SIDE, CLUMP_SPACING, PATCH_DETAIL_REPEAT } =
  config;

export const computeGridOriginCell = Fn<[playerXZ: Node<"vec2">], Node<"vec2">>(
  ([playerXZ]) => {
    const playerCell = floor(playerXZ.div(CLUMP_SPACING));
    return playerCell.sub(CLUMPS_PER_SIDE / 2);
  },
);

export const computeClumpRoot = Fn<[playerXZ: Node<"vec2">], Node<"vec2">>(
  ([playerXZ]) => {
    const clumpIndex = float(instanceIndex);
    const row = floor(clumpIndex.div(CLUMPS_PER_SIDE));
    const column = clumpIndex.mod(CLUMPS_PER_SIDE);
    const slot = vec2(column, row);

    const gridOrigin = computeGridOriginCell(playerXZ);
    const cellFromOrigin = mod(slot.sub(gridOrigin), CLUMPS_PER_SIDE);
    const cell = gridOrigin.add(cellFromOrigin);

    const jitter = vec2(
      hash(instanceIndex.add(4321)),
      hash(instanceIndex.add(1234)),
    );
    return cell.add(jitter).mul(CLUMP_SPACING);
  },
);

export const placeClump = (
  clumpRoots: ClumpRootBuffer,
  clumpGrowth: ClumpGrowthBuffer,
  rootXZ: Node<"vec2">,
  terrainMasks: TextureNode,
  heightmap: TextureNode,
  noiseAtlas: TextureNode,
) => {
  const mapUv = computeMapUvByPosition(rootXZ);
  const heightmapUv = vec2(mapUv.x, float(1).sub(mapUv.y));
  const terrainHeight = heightmap.sample(heightmapUv).r;
  const grassMask = terrainMasks.sample(mapUv).g;
  const maskGrowth = grassMask.sub(0.25).div(0.75).clamp();

  const patchUv = rootXZ.div(TILE_SIZE);
  const patchDetailUv = patchUv.mul(PATCH_DETAIL_REPEAT);
  const patchNoise = noiseAtlas.sample(patchUv).g;
  const patchDetailNoise = noiseAtlas.sample(patchDetailUv).g;
  const blendedPatchNoise = mix(patchNoise, patchDetailNoise, 0.5);
  const lushness = smoothstep(0.38, 0.62, blendedPatchNoise).toVar();
  const dryness = float(1).sub(lushness).mul(maskGrowth);

  clumpRoots
    .element(instanceIndex)
    .assign(vec4(rootXZ, terrainHeight, dryness));
  clumpGrowth.element(instanceIndex).assign(vec2(maskGrowth, lushness));
};
