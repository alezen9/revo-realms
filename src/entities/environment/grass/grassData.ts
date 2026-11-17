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

const { CLUMP_COUNT, BLADE_COUNT } = config;

export const visibilityLayout = {
  bladeMask: 0xff,
  lodShift: 8,
  lodMask: 0x3,
  offsetShift: 10,
  offsetMask: 0x1fffff,
  activeBit: 0x80000000,
  inactiveMask: 0x7fffffff,
} as const;

export type ClumpRootBuffer = ReturnType<typeof createClumpRootBuffer>;
export type ClumpGrowthBuffer = ReturnType<typeof createClumpGrowthBuffer>;
export type ClumpVisibilityBuffer = ReturnType<
  typeof createClumpVisibilityBuffer
>;
export type ClumpCrushBuffer = ReturnType<typeof createClumpCrushBuffer>;
export type BladeBuffer = ReturnType<typeof createBladeBuffer>;
export type VisibleIndexBuffer = ReturnType<typeof createVisibleIndexBuffer>;

// component  bits   value
// x          0..31  root world x
// y          0..31  root world z
// z          0..31  terrain height
// w          0..31  dryness
export const createClumpRootBuffer = () => instancedArray(CLUMP_COUNT, "vec4");

// component  bits   value
// x          0..31  mask growth
// y          0..31  lushness
export const createClumpGrowthBuffer = () =>
  instancedArray(CLUMP_COUNT, "vec2");

// component  bits    value
// scalar      0..7   visible blade mask
// scalar      8..9   selected lod
// scalar     10..30  draw offset within lod
// scalar     31      active in current update
export const createClumpVisibilityBuffer = () =>
  instancedArray(CLUMP_COUNT, "uint");

// component  bits   value
// scalar     0..31  crush: 0 standing, 1 fully crushed
export const createClumpCrushBuffer = () =>
  instancedArray(CLUMP_COUNT, "float");

// component  bits    value
// x           0..15  lean x
// x          16..31  lean z
// y           0..15  blade scale
// y          16..31  wind lighting projection
export const createBladeBuffer = () => instancedArray(BLADE_COUNT, "uvec2");

// component  bits   value
// scalar     0..31  index of a visible blade
export const createVisibleIndexBuffer = () =>
  instancedArray(BLADE_COUNT, "uint");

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

export const unpackBladeScale = Fn<[blade: Node<"uvec2">], Node<"vec2">>(
  ([blade]) => {
    const scale = vec2(0).toVar();
    scale.assign(unpackHalf2x16(blade.y));
    return scale;
  },
);
