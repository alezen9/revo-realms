import type { Node, TextureNode, UniformNode } from "three/webgpu";
import {
  Break,
  dFdx,
  dFdy,
  float,
  Fn,
  getViewPosition,
  If,
  Loop,
  min,
  mix,
  screenSize,
  uint,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import type { MainScenePass } from "../../passes/MainScenePass";
import { stage } from "../../Stage";
import {
  getBlendedRadiusLevel,
  getBlendedReceiverLevel,
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getReceiverLevel,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_SEARCH_LEVEL,
} from "../shadowConfig";
import { getFilterRotation, ShadowPenumbra } from "./ShadowPenumbra";

const MAX_RECEIVER_SLOPE = 4;
const MIN_DETERMINANT = 1e-12;

export class ShadowSampler {
  private readonly penumbra;

  constructor(
    private readonly scene: MainScenePass,
    private readonly cache: ShadowPageCache,
    uLightRadius: UniformNode<"float", number>,
  ) {
    this.penumbra = new ShadowPenumbra(cache, uLightRadius);
  }

  sampleDepth = Fn<[uv: Node<"vec2">], Node<"float">>(([uv]) => {
    const { depth } = this.scene;
    const pixel = uv.mul(screenSize).toUVec2();
    return getReceiverDepth(depth, pixel);
  });

  // xyz -> world position
  // w -> view distance
  getReceiver = Fn<[uv: Node<"vec2">, depth: Node<"float">], Node<"vec4">>(
    ([uv, depth]) => {
      const projectionInverse = stage.uCurrentCameraProjectionInverse;
      const view = getViewPosition(uv, depth, projectionInverse).toVar();
      const viewPosition = vec4(view, 1);
      const world = stage.uCurrentCameraWorldMatrix.mul(viewPosition).xyz;
      return vec4(world, view.length());
    },
  );

  // 1 -> lit
  // 0 -> shadowed
  sample = Fn<
    [position: Node<"vec3">, viewDistance: Node<"float">],
    Node<"float">
  >(([position, viewDistance]) => {
    const { cache } = this;
    const lightPosition = getLightPosition(position).toVar();
    const sunDirection = shadowClipmap.uShadowDirection;
    const lightDistance = position.dot(sunDirection).toVar();
    const visibility = float(1).toVar();
    Loop(
      {
        start: getReceiverLevel(viewDistance),
        end: uint(SHADOW_LEVEL_COUNT),
        type: "uint",
      },
      ({ i: level }) => {
        const pagePosition = lightPosition.div(getPageSize(level)).toVar();
        const coordinate = getPageCoordinate(pagePosition);
        const slot = cache.lookupPage(coordinate, level).toVar();
        If(slot.greaterThan(0), () => {
          const texel = getStoredTexel(pagePosition);
          visibility.assign(cache.isTexelLit(slot, texel, lightDistance));
          Break();
        });
      },
    );
    return visibility;
  });

  // x -> visibility
  // y -> penumbra radius in meters
  resolveVisibility = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"vec2">
  >(([receiver, slope]) => {
    const { penumbra } = this;
    const world = receiver.xyz.toVar();
    const receiverLevel = getBlendedReceiverLevel(receiver.w).toVar();
    const searchLevel = uint(receiverLevel.max(SHADOW_SEARCH_LEVEL));
    const blockers = penumbra.searchBlockers(world, slope, searchLevel).toVar();
    const radiusMeters = blockers.x.toVar();
    const hasBlockers = blockers.y.greaterThan(0);
    const visibility = float(1).toVar();
    If(hasBlockers, () => {
      const radiusLevel = getBlendedRadiusLevel(radiusMeters);
      const blendedLevel = receiverLevel.max(radiusLevel).toVar();
      const fineLevel = uint(blendedLevel).toVar();
      const rotation = getFilterRotation(world, uint(receiverLevel)).toVar();
      const fine = penumbra
        .filterVisibility(world, slope, radiusMeters, fineLevel, rotation)
        .toVar();
      visibility.assign(fine.x);

      const isFineResident = fine.y.greaterThan(0);
      const coarseWeight = isFineResident
        .select(blendedLevel.fract(), float(1))
        .toVar();
      const hasCoarserLevel = fineLevel.lessThan(SHADOW_LEVEL_COUNT - 1);
      If(hasCoarserLevel.and(coarseWeight.greaterThan(0)), () => {
        const coarse = penumbra.filterVisibility(
          world,
          slope,
          radiusMeters,
          fineLevel.add(1),
          rotation,
        );
        visibility.assign(mix(visibility, coarse.x, coarseWeight));
      });
    });
    return vec2(visibility, radiusMeters);
  });
}

export const getReceiverDepth = Fn<
  [depth: TextureNode, pixel: Node<"uvec2">],
  Node<"float">
>(([depth, pixel]) => {
  return min(
    depth.load(pixel).level(uint(0)).r,
    depth.load(pixel).level(uint(1)).r,
    depth.load(pixel).level(uint(2)).r,
    depth.load(pixel).level(uint(3)).r,
  );
});

export const getReceiverSlope = Fn<[world: Node<"vec3">], Node<"vec2">>(
  ([world]) => {
    const lightPosition = getLightPosition(world);
    const lightDistance = world.dot(shadowClipmap.uShadowDirection);
    const lightDx = dFdx(lightPosition).toVar();
    const lightDy = dFdy(lightPosition).toVar();
    const distanceDx = dFdx(lightDistance).toVar();
    const distanceDy = dFdy(lightDistance).toVar();
    const determinant = lightDx.x.mul(lightDy.y).sub(lightDx.y.mul(lightDy.x));
    const determinantSize = determinant.abs();
    const divisor = determinantSize.max(MIN_DETERMINANT);
    const safeDeterminant = determinant
      .greaterThanEqual(0)
      .select(divisor, divisor.negate());
    const slopeX = distanceDx.mul(lightDy.y).sub(distanceDy.mul(lightDx.y));
    const slopeY = lightDx.x.mul(distanceDy).sub(lightDy.x.mul(distanceDx));
    const slope = vec2(slopeX, slopeY).div(safeDeterminant);
    const slopeLength = slope.length().max(MAX_RECEIVER_SLOPE);
    const slopeScale = float(MAX_RECEIVER_SLOPE).div(slopeLength);
    const clampedSlope = slope.mul(slopeScale);
    const hasSlope = determinantSize.greaterThan(MIN_DETERMINANT);
    return hasSlope.select(clampedSlope, vec2(0));
  },
);

const getStoredTexel = Fn<[pagePosition: Node<"vec2">], Node<"uvec2">>(
  ([pagePosition]) => {
    const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS).floor();
    const texel = pageTexel.clamp(0, SHADOW_PAGE_TEXELS - 1);
    return uvec2(texel.add(SHADOW_PAGE_APRON));
  },
);
