import type { Node, TextureNode } from "three/webgpu";
import {
  dFdx,
  dFdy,
  float,
  Fn,
  getViewPosition,
  If,
  log2,
  Loop,
  max,
  min,
  screenSize,
  step,
  uint,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  getFinestLevel,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageMeters,
  getTexelMeters,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import {
  getDepthIndex,
  SLICES_PER_PAGE,
  type ShadowPageCache,
} from "../pages/ShadowPageCache";
import type { ShadowPageRequests } from "../pages/ShadowPageRequests";
import {
  SHADOW_FIRST_TEXEL_METERS,
  SHADOW_LAST_LEVEL,
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";

const MAX_RECEIVER_SLOPE = 4;
const MIN_DETERMINANT = 1e-12;
const TEXEL_BIAS = 3;
const ROW_STRIDE = SHADOW_STORED_PAGE_TEXELS * SLICES_PER_PAGE;

export class ShadowSampler {
  getReceiver = getReceiver;

  constructor(
    private readonly depth: TextureNode,
    private readonly cache: ShadowPageCache,
    private readonly requests: ShadowPageRequests,
  ) {}

  sampleDepth = Fn<[uv: Node<"vec2">], Node<"float">>(([uv]) => {
    const pixel = uv.mul(screenSize).toUVec2();
    return getReceiverDepth(this.depth, pixel);
  });

  // 1 -> lit
  // 0 -> shadowed
  sampleSurface = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([receiver, slope]) => {
    const lightPosition = getLightPosition(receiver.xyz).toVar();
    const finestLevel = getFinestLevel(receiver.w).toVar();
    const shadow = float(0).toVar();
    Loop(
      { start: uint(finestLevel), end: SHADOW_LEVEL_COUNT, type: "uint" },
      ({ i }) => {
        const level = i.toVar();
        const coordinate = getPageCoordinate(lightPosition, level);
        const slot = this.cache.getSlot(getPageKey(coordinate, level)).toVar();
        If(slot.greaterThan(0), () => {
          const levels = vec2(level, finestLevel);
          shadow.addAssign(this.filterPage(slot, lightPosition, slope, levels));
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
    const lightPosition = getLightPosition(position).toVar();
    const finestLevel = getFinestLevel(viewDistance).toVar();
    const shadow = float(0).toVar();
    Loop(
      { start: uint(finestLevel), end: SHADOW_LEVEL_COUNT, type: "uint" },
      ({ i }) => {
        const level = i.toVar();
        const coordinate = getPageCoordinate(lightPosition, level);
        const key = getPageKey(coordinate, level).toVar();
        this.requests.requestPage(key);
        const slot = this.cache.getSlot(key).toVar();
        If(slot.greaterThan(0), () => {
          const texel = uvec2(getPageTexel(lightPosition, level));
          const storedTexel = texel.add(SHADOW_PAGE_APRON);
          const index = getDepthIndex(slot, storedTexel);
          const tap = vec3(0, level, finestLevel);
          shadow.addAssign(this.sampleTexel(index, lightPosition.z, tap));
        });
      },
    );
    return float(1).sub(shadow).max(0);
  });

  // levels: x -> level of the page, y -> finest level the surface reads
  private filterPage = Fn<
    [
      slot: Node<"uint">,
      lightPosition: Node<"vec3">,
      slope: Node<"vec2">,
      levels: Node<"vec2">,
    ],
    Node<"float">
  >(([slot, lightPosition, slope, levels]) => {
    const level = uint(levels.x).toVar();
    const texelMeters = getTexelMeters(level).toVar();
    const position = getPageTexel(lightPosition, level).toVar();
    const center = position.floor().toVar();
    const fraction = position.sub(center).toVar();
    const weightsX = getBlurWeights(fraction.x).toVar();
    const weightsY = getBlurWeights(fraction.y).toVar();

    // the surface continues as a plane under the neighbouring texels
    const texelSlope = slope.mul(texelMeters).toVar();
    const centerOffset = vec2(0.5).sub(fraction);
    const centerDistance = lightPosition.z.add(texelSlope.dot(centerOffset));
    const top = centerDistance.sub(texelSlope.y).toVar();
    const middle = centerDistance.toVar();
    const bottom = centerDistance.add(texelSlope.y).toVar();

    const bias = texelMeters.mul(TEXEL_BIAS).add(texelSlope.length());
    const tap = vec3(bias, levels).toVar();
    const storedCenter = uvec2(center).add(SHADOW_PAGE_APRON);
    const index = getDepthIndex(slot, storedCenter).toVar();
    const topIndex = index.sub(ROW_STRIDE);
    const bottomIndex = index.add(ROW_STRIDE);
    const rows = vec3(
      this.sampleRow(topIndex, vec2(top, texelSlope.x), weightsX, tap),
      this.sampleRow(index, vec2(middle, texelSlope.x), weightsX, tap),
      this.sampleRow(bottomIndex, vec2(bottom, texelSlope.x), weightsX, tap),
    );
    return rows.dot(weightsY);
  });

  // surface: x -> distance along the sun ray, y -> its change per texel
  private sampleRow = Fn<
    [
      index: Node<"uint">,
      surface: Node<"vec2">,
      weights: Node<"vec3">,
      tap: Node<"vec3">,
    ],
    Node<"float">
  >(([index, surface, weights, tap]) => {
    const leftIndex = index.sub(SLICES_PER_PAGE);
    const rightIndex = index.add(SLICES_PER_PAGE);
    const leftDistance = surface.x.sub(surface.y);
    const rightDistance = surface.x.add(surface.y);
    const shadows = vec3(
      this.sampleTexel(leftIndex, leftDistance, tap),
      this.sampleTexel(index, surface.x, tap),
      this.sampleTexel(rightIndex, rightDistance, tap),
    );
    return shadows.dot(weights);
  });

  // tap: x -> depth bias, y -> level of the page, z -> finest level
  private sampleTexel = Fn<
    [index: Node<"uint">, distance: Node<"float">, tap: Node<"vec3">],
    Node<"float">
  >(([index, distance, tap]) => {
    const casters = this.cache.loadCasters(index);
    const gaps = vec2(distance).sub(casters).toVar();
    const isBlocked = step(vec2(tap.x), gaps);
    const shadows = getLevelWeights(gaps, tap.y, tap.z).mul(isBlocked).toVar();
    // both slices block the same ray, so it counts once
    return max(shadows.x, shadows.y);
  });
}

// 1 where a caster's blur is one texel wide, 0 one level away from there
const getLevelWeights = Fn<
  [gaps: Node<"vec2">, level: Node<"float">, finestLevel: Node<"float">],
  Node<"vec2">
>(([gaps, level, finestLevel]) => {
  const blurRadii = gaps.mul(shadowClipmap.uLightRadius);
  const blurInTexels = blurRadii.div(SHADOW_FIRST_TEXEL_METERS).max(1);
  const matchingLevels = log2(blurInTexels)
    .max(finestLevel)
    .min(SHADOW_LAST_LEVEL);
  const levelsAway = matchingLevels.sub(level).abs();
  return vec2(1).sub(levelsAway).max(0);
});

const getPageTexel = Fn<
  [lightPosition: Node<"vec3">, level: Node<"uint">],
  Node<"vec2">
>(([lightPosition, level]) => {
  const pagePosition = lightPosition.xy.div(getPageMeters(level).xy);
  return pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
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

// xyz -> world position
// w -> view distance
export const getReceiver = Fn<
  [uv: Node<"vec2">, depth: Node<"float">],
  Node<"vec4">
>(([uv, depth]) => {
  const { uCameraProjectionInverse, uCameraWorldMatrix } = shadowClipmap;
  const view = getViewPosition(uv, depth, uCameraProjectionInverse).toVar();
  const world = uCameraWorldMatrix.mul(vec4(view, 1)).xyz;
  return vec4(world, view.length());
});

// how much further from the sun the surface gets per meter across the rays
export const getReceiverSlope = Fn<[world: Node<"vec3">], Node<"vec2">>(
  ([world]) => {
    const lightPosition = getLightPosition(world).toVar();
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
    const slopeLength = slope.length().max(MAX_RECEIVER_SLOPE);
    const slopeScale = float(MAX_RECEIVER_SLOPE).div(slopeLength);
    const clampedSlope = slope.mul(slopeScale);
    const hasSlope = determinantSize.greaterThan(MIN_DETERMINANT);
    return hasSlope.select(clampedSlope, vec2(0));
  },
);
