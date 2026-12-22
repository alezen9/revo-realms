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
  getSliceBits,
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
  SHADOW_SLICES_IN_FRONT,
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

// distances along the sun ray are measured by the blur they give, in texels,
// so depth bias and slope are the same at every level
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
    const bias = steepness.add(getBlur(float(TEXEL_BIAS))).toVar();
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
        const tap = vec2(bias, smallestBlur.div(exp2(float(level)))).toVar();
        const slice = coordinate.z;
        const readSlices = getSliceBits(
          slice.sub(SHADOW_SLICES_IN_FRONT),
          slice,
        );
        const casterPages = this.cache.getCasterPages(column);
        If(casterPages.bitAnd(readSlices).notEqual(0), () => {
          const nextSurface = surface.add(vec3(0, 0, 1));
          const farSurface = surface.add(vec3(0, 0, 2));
          const own = this.samplePage(column, slice, surface, slope, tap);
          const next = this.samplePage(
            column,
            slice.sub(1),
            nextSurface,
            slope,
            tap,
          );
          const far = this.samplePage(
            column,
            slice.sub(2),
            farSurface,
            slope,
            tap,
          );
          shadow.addAssign(own.add(next).add(far));
        });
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
        const tap = vec2(0, smallestBlur.div(exp2(float(level)))).toVar();
        const slice = coordinate.z;
        this.requests.requestPages(column, slice);
        const nextPoint = point.add(vec3(0, 0, 1));
        const farPoint = point.add(vec3(0, 0, 2));
        const own = this.samplePagePoint(column, slice, point, tap);
        const next = this.samplePagePoint(column, slice.sub(1), nextPoint, tap);
        const far = this.samplePagePoint(column, slice.sub(2), farPoint, tap);
        shadow.addAssign(own.add(next).add(far));
      },
    );
    return float(1).sub(shadow).max(0);
  });

  private samplePagePoint = Fn<
    [
      column: Node<"uint">,
      slice: Node<"uint">,
      point: Node<"vec3">,
      tap: Node<"vec2">,
    ],
    Node<"float">
  >(([column, slice, point, tap]) => {
    const slot = this.cache.getSlot(getPageKey(column, slice));
    const texel = uvec2(point.xy.mul(SHADOW_PAGE_TEXELS));
    const index = getTexelIndex(slot, texel.add(SHADOW_PAGE_APRON));
    return this.sampleTexel(index, point.z, tap);
  });

  // surface: xy -> place in the page, z -> texels of blur past the start of its slice
  private samplePage = Fn<
    [
      column: Node<"uint">,
      slice: Node<"uint">,
      surface: Node<"vec3">,
      slope: Node<"vec2">,
      tap: Node<"vec2">,
    ],
    Node<"float">
  >(([column, slice, surface, slope, tap]) => {
    const slot = this.cache.getSlot(getPageKey(column, slice)).toVar();
    const nearestCaster = this.cache.getNearestCaster(slot, surface.xy).toVar();
    const steepness = slope.abs().dot(vec2(1));
    const largestBlur = surface.z
      .sub(nearestCaster)
      .add(steepness.mul(TAP_REACH))
      .toVar();
    const hasCasters = nearestCaster.lessThan(1);
    const isInFront = largestBlur.greaterThan(tap.x);
    const isBlurred = largestBlur.max(tap.y).greaterThan(MIN_VISIBLE_BLUR);
    const shadow = float(0).toVar();
    If(hasCasters.and(isInFront).and(isBlurred), () => {
      shadow.assign(this.filterPage(slot, surface, slope, tap));
    });
    return shadow;
  });

  private filterPage = Fn<
    [
      slot: Node<"uint">,
      surface: Node<"vec3">,
      slope: Node<"vec2">,
      tap: Node<"vec2">,
    ],
    Node<"float">
  >(([slot, surface, slope, tap]) => {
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
    const rows = vec3(
      this.sampleRow(topIndex, vec2(top, slope.x), weightsX, tap),
      this.sampleRow(index, vec2(middle, slope.x), weightsX, tap),
      this.sampleRow(bottomIndex, vec2(bottom, slope.x), weightsX, tap),
    );
    return rows.dot(weightsY);
  });

  // surface: x -> distance past the start of the slice, y -> its change per texel
  private sampleRow = Fn<
    [
      index: Node<"uint">,
      surface: Node<"vec2">,
      weights: Node<"vec3">,
      tap: Node<"vec2">,
    ],
    Node<"float">
  >(([index, surface, weights, tap]) => {
    const leftDistance = surface.x.sub(surface.y);
    const rightDistance = surface.x.add(surface.y);
    const shadows = vec3(
      this.sampleTexel(index.sub(1), leftDistance, tap),
      this.sampleTexel(index, surface.x, tap),
      this.sampleTexel(index.add(1), rightDistance, tap),
    );
    return shadows.dot(weights);
  });

  // tap: x -> depth bias, y -> smallest blur
  private sampleTexel = Fn<
    [index: Node<"uint">, distance: Node<"float">, tap: Node<"vec2">],
    Node<"float">
  >(([index, distance, tap]) => {
    const texel = this.cache.loadTexel(index).toVar();
    const blur = distance.sub(getSlicePosition(texel)).toVar();
    const isBlocked = step(tap.x, blur);
    const levelWeight = getLevelWeight(blur.max(tap.y));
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

// the blur a distance along the sun ray gives
const getBlur = Fn<[distance: Node<"float">], Node<"float">>(([distance]) =>
  distance.mul(shadowClipmap.uLightRadius),
);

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
    const maxSlope = getBlur(float(MAX_RECEIVER_SLOPE)).toVar();
    const clampedSlope = slope.clamp(maxSlope.negate(), maxSlope);
    const hasSlope = determinantSize.greaterThan(MIN_DETERMINANT);
    return hasSlope.select(clampedSlope, vec2(0));
  },
);
