import { Fn, packHalf2x16, uint, unpackHalf2x16, uvec2, vec2 } from "three/tsl";
import type { Node, StorageBufferNode } from "three/webgpu";

export const visibilityLayout = {
  bladeMask: 0xff,
  lodShift: 8,
  lodMask: 0x3,
  offsetShift: 10,
  offsetMask: 0x1fffff,
  activeBit: 0x80000000,
  inactiveMask: 0x7fffffff,
} as const;

export type ClumpRootBuffer = StorageBufferNode<"vec4">;
export type ClumpGrowthBuffer = StorageBufferNode<"vec2">;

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
