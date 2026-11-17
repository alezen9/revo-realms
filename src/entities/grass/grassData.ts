import {
  Fn,
  instancedArray,
  packHalf2x16,
  uint,
  unpackHalf2x16,
  uvec2,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { config } from "./grassConfig";

const { CLUMP_COUNT, BLADE_COUNT, LOD_COUNT } = config;

export type ClumpRootBuffer = ReturnType<typeof createClumpRootBuffer>;
export type ClumpGrowthBuffer = ReturnType<typeof createClumpGrowthBuffer>;
export type ClumpVisibilityBuffer = ReturnType<
  typeof createClumpVisibilityBuffer
>;
export type ClumpCrushBuffer = ReturnType<typeof createClumpCrushBuffer>;
export type BladeBuffer = ReturnType<typeof createBladeBuffer>;
export type VisibleIndexBuffer = ReturnType<typeof createVisibleIndexBuffer>;

// x -> root x, y -> root z, z -> terrain height, w -> dryness
export const createClumpRootBuffer = () => instancedArray(CLUMP_COUNT, "vec4");

// x -> mask growth, y -> lushness
export const createClumpGrowthBuffer = () =>
  instancedArray(CLUMP_COUNT, "vec2");

// bits 0..7 -> blade visibility, bits 8..9 -> previous geometry lod
export const createClumpVisibilityBuffer = () =>
  instancedArray(CLUMP_COUNT, "uint");

// 0 -> standing, 1 -> fully crushed
export const createClumpCrushBuffer = () =>
  instancedArray(CLUMP_COUNT, "float");

// x -> half pair of lean x and lean z, y -> half pair of scale and wind projection
export const createBladeBuffer = () => instancedArray(BLADE_COUNT, "uvec2");

export const createVisibleIndexBuffer = () =>
  instancedArray(BLADE_COUNT * LOD_COUNT, "uint");

export const packBlade = Fn<
  [leanXZ: Node<"vec2">, scale: Node<"float">, windProjection: Node<"float">],
  Node<"uvec2">
>(([leanXZ, scale, windProjection]) => {
  const packedLean = uint(0).toVar();
  const packedScale = uint(0).toVar();
  packedLean.assign(packHalf2x16(leanXZ));
  packedScale.assign(packHalf2x16(vec2(scale, windProjection)));
  return uvec2(packedLean, packedScale);
});

export const unpackBladeLean = Fn<[blade: Node<"uvec2">], Node<"vec2">>(
  ([blade]) => {
    const leanXZ = vec2(0).toVar();
    leanXZ.assign(unpackHalf2x16(blade.x));
    return leanXZ;
  },
);

// x -> scale, y -> wind projection
export const unpackBladeScale = Fn<[blade: Node<"uvec2">], Node<"vec2">>(
  ([blade]) => {
    const scale = vec2(0).toVar();
    scale.assign(unpackHalf2x16(blade.y));
    return scale;
  },
);
