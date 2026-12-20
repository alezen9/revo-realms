import type { Node, TextureNode } from "three/webgpu";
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
  vec3,
  vec4,
} from "three/tsl";
import type { MainScenePass } from "../../passes/MainScenePass";
import { stage } from "../../Stage";
import {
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
} from "../shadowConfig";

const MAX_RECEIVER_SLOPE = 4;
const MIN_DETERMINANT = 1e-12;
const TEXEL_BIAS = 3;

export class ShadowSampler {
  constructor(
    private readonly scene: MainScenePass,
    private readonly cache: ShadowPageCache,
  ) {}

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
  // y -> blocker gap in meters
  resolveVisibility = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"vec2">
  >(([receiver, slope]) => {
    const world = receiver.xyz;
    const blendedLevel = getBlendedReceiverLevel(receiver.w).toVar();
    const level = uint(blendedLevel).toVar();
    const fine = getShadowReceiver(world, level, slope).toVar();
    const fineCoordinate = getPageCoordinate(fine.xy);
    const fineSlot = this.cache.lookupPage(fineCoordinate, level).toVar();
    // a missing page reads the coarser level, which is always requested
    const isResident = fineSlot.greaterThan(0);
    const fade = isResident.select(blendedLevel.fract(), float(1)).toVar();
    const shadow = vec2(1, 0).toVar();
    If(fade.lessThan(1), () => {
      const fineSlope = slope.mul(getPageSize(level));
      shadow.assign(this.filterPage(fine, fineSlot, fineSlope));
    });
    // only the level crossfade band and missing pages pay for a second page
    If(fade.greaterThan(0), () => {
      const isLastLevel = level.equal(SHADOW_LEVEL_COUNT - 1);
      const coarseLevel = isLastLevel.select(level, level.add(1)).toVar();
      const coarse = getShadowReceiver(world, coarseLevel, slope).toVar();
      const coarseCoordinate = getPageCoordinate(coarse.xy);
      const coarseSlot = this.cache.lookupPage(coarseCoordinate, coarseLevel);
      const coarseSlope = slope.mul(getPageSize(coarseLevel));
      const coarseShadow = this.filterPage(coarse, coarseSlot, coarseSlope);
      shadow.assign(mix(shadow, coarseShadow, fade));
    });
    return shadow;
  });

  // x -> visibility
  // y -> blocker gap in meters
  private filterPage = Fn<
    [receiver: Node<"vec4">, slot: Node<"uint">, slope: Node<"vec2">],
    Node<"vec2">
  >(([receiver, slot, slope]) => {
    const { cache } = this;
    const visibility = float(1).toVar();
    // most pages hold no casters, skip their nine depth reads
    If(cache.hasCasters(slot), () => {
      visibility.assign(this.sampleTent(slot, receiver, slope));
    });
    const texel = getStoredTexel(receiver.xy);
    const minimumGap = receiver.w.mul(2);
    const gap = cache.getBlockerGap(slot, texel, receiver.z, minimumGap);
    return vec2(visibility, gap);
  });

  private sampleTent = Fn<
    [slot: Node<"uint">, receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([slot, receiver, slope]) => {
    const position = receiver.xy.fract().mul(SHADOW_PAGE_TEXELS).sub(1);
    const origin = position.floor().toVar();
    const fraction = position.sub(origin).toVar();
    const weightsX = getTentWeights(fraction.x);
    const weightsY = getTentWeights(fraction.y);
    const base = uvec2(origin.add(SHADOW_PAGE_APRON)).toVar();
    const row = this.sampleTentRow;
    const top = row(slot, base, receiver, slope);
    const middle = row(slot, base.add(uvec2(0, 1)), receiver, slope);
    const bottom = row(slot, base.add(uvec2(0, 2)), receiver, slope);

    const topSum = addTentRow(float(0), top, weightsX, weightsY.x);
    const middleSum = addTentRow(topSum, middle, weightsX, weightsY.y);
    return addTentRow(middleSum, bottom, weightsX, weightsY.z);
  });

  private sampleTentRow = Fn<
    [
      slot: Node<"uint">,
      start: Node<"uvec2">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
    ],
    Node<"vec3">
  >(([slot, start, receiver, slope]) => {
    const middle = start.add(uvec2(1, 0));
    const end = start.add(uvec2(2, 0));
    const left = this.sampleTentTexel(slot, start, receiver, slope);
    const center = this.sampleTentTexel(slot, middle, receiver, slope);
    const right = this.sampleTentTexel(slot, end, receiver, slope);
    return vec3(left, center, right);
  });

  private sampleTentTexel = Fn<
    [
      slot: Node<"uint">,
      texel: Node<"uvec2">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
    ],
    Node<"float">
  >(([slot, texel, receiver, slope]) => {
    const texelCenter = vec2(texel).add(0.5 - SHADOW_PAGE_APRON);
    const texelUv = texelCenter.div(SHADOW_PAGE_TEXELS);
    const position = receiver.xy.floor().add(texelUv);
    const pageOffset = position.sub(receiver.xy);
    const distance = receiver.z.add(slope.dot(pageOffset));
    const biasedDistance = distance.sub(receiver.w);
    const visibility = this.cache
      .isTexelLit(slot, texel, biasedDistance)
      .toVar();
    // materialize the binary result before weighting to preserve tent rounding
    return float(uint(visibility));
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

// xy -> page position
// z -> light distance
// w -> depth bias
const getShadowReceiver = Fn<
  [world: Node<"vec3">, level: Node<"uint">, slope: Node<"vec2">],
  Node<"vec4">
>(([world, level, slope]) => {
  const pageSize = getPageSize(level).toVar();
  const texelMeters = pageSize.div(SHADOW_PAGE_TEXELS);
  const slopeBias = slope.mul(pageSize).length().div(SHADOW_PAGE_TEXELS);
  const bias = texelMeters.mul(TEXEL_BIAS).add(slopeBias);
  const pagePosition = getLightPosition(world).div(pageSize);
  const lightDistance = world.dot(shadowClipmap.uShadowDirection);
  return vec4(pagePosition, lightDistance, bias);
});

const getStoredTexel = Fn<[pagePosition: Node<"vec2">], Node<"uvec2">>(
  ([pagePosition]) => {
    const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS).floor();
    const texel = pageTexel.clamp(0, SHADOW_PAGE_TEXELS - 1);
    return uvec2(texel.add(SHADOW_PAGE_APRON));
  },
);

const getTentWeights = Fn<[fraction: Node<"float">], Node<"vec3">>(
  ([fraction]) => vec3(float(1).sub(fraction).mul(0.5), 0.5, fraction.mul(0.5)),
);

const addTentRow = Fn<
  [
    sum: Node<"float">,
    row: Node<"vec3">,
    weights: Node<"vec3">,
    rowWeight: Node<"float">,
  ],
  Node<"float">
>(([sum, row, weights, rowWeight]) => {
  const left = row.x.mul(weights.x.mul(rowWeight));
  const middle = row.y.mul(weights.y.mul(rowWeight));
  const right = row.z.mul(weights.z.mul(rowWeight));
  return sum.add(left).add(middle).add(right);
});
