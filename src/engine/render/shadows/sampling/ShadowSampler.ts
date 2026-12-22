import type { Node } from "three/webgpu";
import {
  dFdx,
  dFdy,
  exp2,
  float,
  Fn,
  If,
  Loop,
  step,
  uint,
  uvec2,
  uvec3,
  vec2,
  vec3,
} from "three/tsl";
import {
  getColumn,
  getFinestLevel,
  getLastLevel,
  getPageCoordinate,
  getPageKey,
  getReadPosition,
  getSmallestBlur,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import {
  getCoverage,
  getCoveredPoints,
  getSlicePosition,
  getTexelIndex,
  type ShadowPageCache,
} from "../pages/ShadowPageCache";
import type { ShadowPageRequests } from "../pages/ShadowPageRequests";
import {
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";

const TEXELS_PER_PAGE = vec3(SHADOW_PAGE_TEXELS, SHADOW_PAGE_TEXELS, 1);
// a level shows nothing blurred less than this many of its texels
const MIN_VISIBLE_BLUR = 0.5;
// farthest blur tap from the surface, in texels
const TAP_REACH = 1.5;
const MAX_RECEIVER_SLOPE = 16;
const MIN_DETERMINANT = 1e-7;
const TEXEL_BIAS = 3;

// depth along the light is measured in texels of blur at each level
export class ShadowSampler {
  constructor(
    private readonly cache: ShadowPageCache,
    private readonly requests: ShadowPageRequests,
  ) {}

  // 1 -> lit
  // 0 -> shadowed
  sampleSurface = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([receiver, slope]) => {
    const finestLevel = getFinestLevel(receiver.w).toVar();
    const smallestBlur = getSmallestBlur(finestLevel).toVar();
    const steepness = slope.abs().dot(vec2(1)).toVar();
    const bias = steepness
      .add(shadowClipmap.uLightRadius.mul(TEXEL_BIAS))
      .toVar();
    const lastLevel = getLastLevel(receiver.y, smallestBlur).toVar();
    const shadow = float(0).toVar();
    Loop(
      { start: uint(finestLevel), end: lastLevel.add(1), type: "uint" },
      ({ i }) => {
        const level = i.toVar();
        const pagePosition = getReadPosition(receiver.xyz, level).toVar();
        const coordinate = getPageCoordinate(pagePosition).toVar();
        const column = getColumn(coordinate, level).toVar();
        const surface = pagePosition.fract().toVar();
        const minimumBlur = smallestBlur.div(exp2(float(level)));
        const biasAndBlur = vec2(bias, minimumBlur).toVar();
        const slots = this.getSliceSlots(column, coordinate.z).toVar();
        const oneAhead = surface.add(vec3(0, 0, 1));
        const twoAhead = surface.add(vec3(0, 0, 2));
        const sample = this.samplePage;
        const current = sample(slots.x, surface, slope, biasAndBlur);
        const first = sample(slots.y, oneAhead, slope, biasAndBlur);
        const second = sample(slots.z, twoAhead, slope, biasAndBlur);
        shadow.addAssign(current.add(first).add(second));
      },
    );
    return float(1).sub(shadow).max(0);
  });

  // for points in the air, the pages they read are asked for one frame ahead
  samplePoint = Fn<
    [position: Node<"vec3">, viewDistance: Node<"float">],
    Node<"float">
  >(([position, viewDistance]) => {
    const finestLevel = getFinestLevel(viewDistance).toVar();
    const smallestBlur = getSmallestBlur(finestLevel).toVar();
    const lastLevel = getLastLevel(position.y, smallestBlur).toVar();
    const shadow = float(0).toVar();
    Loop(
      { start: uint(finestLevel), end: lastLevel.add(1), type: "uint" },
      ({ i }) => {
        const level = i.toVar();
        const pagePosition = getReadPosition(position, level).toVar();
        const coordinate = getPageCoordinate(pagePosition).toVar();
        const column = getColumn(coordinate, level).toVar();
        const point = pagePosition.fract().toVar();
        const minimumBlur = smallestBlur.div(exp2(float(level)));
        const biasAndBlur = vec2(0, minimumBlur).toVar();
        const slice = coordinate.z;
        this.requests.requestPages(column, slice);
        const slots = this.getSliceSlots(column, slice).toVar();
        const local = uvec2(point.xy.mul(SHADOW_PAGE_TEXELS));
        const texel = local.add(SHADOW_PAGE_APRON).toVar();
        const current = getTexelIndex(slots.x, texel);
        const first = getTexelIndex(slots.y, texel);
        const second = getTexelIndex(slots.z, texel);
        const sample = this.sampleTexel;
        const atPoint = sample(current, point.z, biasAndBlur);
        const oneAhead = sample(first, point.z.add(1), biasAndBlur);
        const twoAhead = sample(second, point.z.add(2), biasAndBlur);
        shadow.addAssign(atPoint.add(oneAhead).add(twoAhead));
      },
    );
    return float(1).sub(shadow).max(0);
  });

  // x -> receiver slice
  // y -> one slice toward the light
  // z -> two slices toward the light
  private getSliceSlots = Fn<
    [column: Node<"uint">, slice: Node<"uint">],
    Node<"uvec3">
  >(([column, slice]) => {
    const { getSlot } = this.cache;
    return uvec3(
      getSlot(getPageKey(column, slice)),
      getSlot(getPageKey(column, slice.sub(1))),
      getSlot(getPageKey(column, slice.sub(2))),
    );
  });

  // xy -> position within the page
  // z -> distance from the slice start in texels of blur
  private samplePage = Fn<
    [
      slot: Node<"uint">,
      surface: Node<"vec3">,
      slope: Node<"vec2">,
      biasAndBlur: Node<"vec2">,
    ],
    Node<"float">
  >(([slot, surface, slope, biasAndBlur]) => {
    const nearestCaster = this.cache.getNearestCaster(slot, surface.xy).toVar();
    const steepness = slope.abs().dot(vec2(1));
    const largestBlur = surface.z
      .sub(nearestCaster)
      .add(steepness.mul(TAP_REACH))
      .toVar();
    const hasCasters = nearestCaster.lessThan(1);
    const depthBias = biasAndBlur.x;
    const minimumBlur = biasAndBlur.y;
    const isInFront = largestBlur.greaterThan(depthBias);
    const isBlurred = largestBlur
      .max(minimumBlur)
      .greaterThan(MIN_VISIBLE_BLUR);
    const shadow = float(0).toVar();
    If(hasCasters.and(isInFront).and(isBlurred), () => {
      shadow.assign(this.filterPage(slot, surface, slope, biasAndBlur));
    });
    return shadow;
  });

  private filterPage = Fn<
    [
      slot: Node<"uint">,
      surface: Node<"vec3">,
      slope: Node<"vec2">,
      biasAndBlur: Node<"vec2">,
    ],
    Node<"float">
  >(([slot, surface, slope, biasAndBlur]) => {
    const position = surface.xy.mul(SHADOW_PAGE_TEXELS).toVar();
    const center = position.floor().toVar();
    const fraction = position.sub(center).toVar();
    const weightsX = getBlurWeights(fraction.x).toVar();
    const weightsY = getBlurWeights(fraction.y).toVar();

    // the surface continues as a plane under the neighbouring texels
    const centerOffset = vec2(0.5).sub(fraction);
    const middle = surface.z.add(slope.dot(centerOffset)).toVar();
    const top = middle.sub(slope.y);
    const bottom = middle.add(slope.y);

    const storedCenter = uvec2(center).add(SHADOW_PAGE_APRON);
    const index = getTexelIndex(slot, storedCenter).toVar();
    const topIndex = index.sub(SHADOW_STORED_PAGE_TEXELS);
    const bottomIndex = index.add(SHADOW_STORED_PAGE_TEXELS);
    const rowShadows = vec3(
      this.sampleRow(topIndex, vec2(top, slope.x), weightsX, biasAndBlur),
      this.sampleRow(index, vec2(middle, slope.x), weightsX, biasAndBlur),
      this.sampleRow(bottomIndex, vec2(bottom, slope.x), weightsX, biasAndBlur),
    );
    return rowShadows.dot(weightsY);
  });

  // x -> distance from the slice start
  // y -> distance change per texel
  private sampleRow = Fn<
    [
      index: Node<"uint">,
      surface: Node<"vec2">,
      weights: Node<"vec3">,
      biasAndBlur: Node<"vec2">,
    ],
    Node<"float">
  >(([index, surface, weights, biasAndBlur]) => {
    const leftDistance = surface.x.sub(surface.y);
    const rightDistance = surface.x.add(surface.y);
    const shadows = vec3(
      this.sampleTexel(index.sub(1), leftDistance, biasAndBlur),
      this.sampleTexel(index, surface.x, biasAndBlur),
      this.sampleTexel(index.add(1), rightDistance, biasAndBlur),
    );
    return shadows.dot(weights);
  });

  // x -> depth bias
  // y -> minimum blur in level texels
  private sampleTexel = Fn<
    [index: Node<"uint">, distance: Node<"float">, biasAndBlur: Node<"vec2">],
    Node<"float">
  >(([index, distance, biasAndBlur]) => {
    const texel = this.cache.loadTexel(index).toVar();
    const blur = distance.sub(getSlicePosition(texel)).toVar();
    const depthBias = biasAndBlur.x;
    const minimumBlur = biasAndBlur.y;
    const isBlocked = step(depthBias, blur);
    const levelWeight = getLevelWeight(blur.max(minimumBlur));
    const coverage = getCoverage(getCoveredPoints(texel));
    return coverage.mul(levelWeight).mul(isBlocked);
  });
}

// 1 where the blur is one texel wide, 0 at half and at twice that,
// where the next level is at 1
const getLevelWeight = Fn<[blur: Node<"float">], Node<"float">>(([blur]) => {
  const fadeIn = blur.mul(2).sub(1);
  const fadeOut = float(2).sub(blur);
  return fadeIn.min(fadeOut).max(0);
});

// quadratic b-spline over three texels
const getBlurWeights = Fn<[fraction: Node<"float">], Node<"vec3">>(
  ([fraction]) => {
    const rest = float(1).sub(fraction).toVar();
    const left = rest.mul(rest).mul(0.5).toVar();
    const right = fraction.mul(fraction).mul(0.5).toVar();
    return vec3(left, float(1).sub(left).sub(right), right);
  },
);

// how much a surface's distance from the sun changes per texel across the rays
// the levels face the sun within a fraction of a degree, so one slope serves all
export const getReceiverSlope = Fn<[world: Node<"vec3">], Node<"vec2">>(
  ([world]) => {
    const lightPosition = getReadPosition(world, uint(0))
      .mul(TEXELS_PER_PAGE)
      .toVar();
    const lightDx = dFdx(lightPosition).toVar();
    const lightDy = dFdy(lightPosition).toVar();
    const determinant = lightDx.x.mul(lightDy.y).sub(lightDx.y.mul(lightDy.x));
    const determinantSize = determinant.abs();
    const divisor = determinantSize.max(MIN_DETERMINANT);
    const safeDeterminant = determinant
      .greaterThanEqual(0)
      .select(divisor, divisor.negate());
    const slopeX = lightDx.z.mul(lightDy.y).sub(lightDy.z.mul(lightDx.y));
    const slopeY = lightDx.x.mul(lightDy.z).sub(lightDy.x.mul(lightDx.z));
    const slope = vec2(slopeX, slopeY).div(safeDeterminant);
    const maxSlope = shadowClipmap.uLightRadius.mul(MAX_RECEIVER_SLOPE).toVar();
    const clampedSlope = slope.clamp(maxSlope.negate(), maxSlope);
    const hasSlope = determinantSize.greaterThan(MIN_DETERMINANT);
    return hasSlope.select(clampedSlope, vec2(0));
  },
);
