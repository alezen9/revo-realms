import type { Node } from "three/webgpu";
import { float, Fn, mix, uint, uvec2, vec2, vec3 } from "three/tsl";
import { getPageCoordinate } from "../pages/ShadowClipmap";
import { getSlotIndex, type ShadowPageCache } from "../pages/ShadowPageCache";
import { SHADOW_PAGE_TEXELS } from "../shadowConfig";
import { getDistanceAt, isPageResident } from "./shadowDepth";

const LAST_TEXEL = SHADOW_PAGE_TEXELS - 1;
const TENT_WIDTH = 3;

type SampleInput = [
  corners: Node<"uvec4">,
  firstPage: Node<"uvec2">,
  position: Node<"vec2">,
  receiver: Node<"vec4">,
  slope: Node<"vec2">,
];

export class ShadowTexels {
  constructor(private readonly layer: ShadowPageCache) {}

  sampleBlocker = Fn<SampleInput, Node<"vec2">>(
    ([corners, firstPage, position, receiver, slope]) => {
      const texelPage = getPageCoordinate(position);
      const page = getCornerPage(corners, firstPage, texelPage).toVar();
      const slot = getSlotIndex(page);
      const pageTexel = position.fract().mul(SHADOW_PAGE_TEXELS);
      const texel = uvec2(pageTexel.clamp(0, LAST_TEXEL)).toVar();
      const distance = getDistanceAt(receiver, slope, position).toVar();
      const minimumGap = receiver.w.mul(2).toVar();
      const gap = this.layer.getBlockerGap(slot, texel, distance, minimumGap);
      const validGap = isPageResident(page).select(gap, float(0)).toVar();
      return vec2(validGap, float(validGap.greaterThan(0)));
    },
  );

  // x -> visibility weighted by resident texels
  // y -> resident weight
  sampleBilinear = Fn<SampleInput, Node<"vec2">>(
    ([corners, firstPage, position, receiver, slope]) => {
      const pageTexel = position.fract().mul(SHADOW_PAGE_TEXELS).sub(0.5);
      const localOrigin = pageTexel.floor().toVar();
      const fraction = pageTexel.sub(localOrigin).toVar();
      const pageStart = getPageCoordinate(position).mul(SHADOW_PAGE_TEXELS);
      // the origin can sit one texel before its page, stay unsigned until the shift back
      const shiftedOrigin = uvec2(localOrigin.add(1));
      const origin = pageStart.add(shiftedOrigin).sub(1).toVar();
      const distance = getDistanceAt(receiver, slope, position);
      // round the bias before normalization so depth ties survive shader optimization
      const biasedDistance = distance
        .sub(receiver.w)
        .max(this.layer.pool.uMinimumDistance)
        .toVar();
      const topRightTexel = origin.add(uvec2(1, 0));
      const bottomLeftTexel = origin.add(uvec2(0, 1));
      const bottomRightTexel = origin.add(uvec2(1, 1));
      const { sampleTexel } = this;
      const topLeft = sampleTexel(corners, firstPage, origin, biasedDistance);
      const topRight = sampleTexel(
        corners,
        firstPage,
        topRightTexel,
        biasedDistance,
      );
      const bottomLeft = sampleTexel(
        corners,
        firstPage,
        bottomLeftTexel,
        biasedDistance,
      );
      const bottomRight = sampleTexel(
        corners,
        firstPage,
        bottomRightTexel,
        biasedDistance,
      );
      const top = mix(topLeft, topRight, fraction.x);
      const bottom = mix(bottomLeft, bottomRight, fraction.x);
      return mix(top, bottom, fraction.y);
    },
  );

  isTentAvailable = Fn<
    [center: Node<"uint">, receiver: Node<"vec4">],
    Node<"bool">
  >(([center, receiver]) => {
    const texelPosition = receiver.xy.fract().mul(SHADOW_PAGE_TEXELS);
    const origin = texelPosition.sub(1).floor();
    const isPastStart = origin.x.min(origin.y).greaterThanEqual(0);
    const lastOrigin = SHADOW_PAGE_TEXELS - TENT_WIDTH;
    const isBeforeEnd = origin.x.max(origin.y).lessThanEqual(lastOrigin);
    return isPageResident(center).and(isPastStart).and(isBeforeEnd);
  });

  sampleTent = Fn<
    [center: Node<"uint">, receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([center, receiver, slope]) => {
    const pageUv = receiver.xy.fract().toVar();
    const position = pageUv.mul(SHADOW_PAGE_TEXELS).sub(1);
    const origin = position.floor().toVar();
    const fraction = position.sub(origin).toVar();
    const weightsX = getTentWeights(fraction.x);
    const weightsY = getTentWeights(fraction.y);
    const slot = center.sub(1);
    const base = uvec2(origin);
    const row = this.sampleTentRow;
    const top = row(slot, base, receiver, slope);
    const middle = row(slot, base.add(uvec2(0, 1)), receiver, slope);
    const bottom = row(slot, base.add(uvec2(0, 2)), receiver, slope);

    const topSum = addTentRow(float(0), top, weightsX, weightsY.x);
    const middleSum = addTentRow(topSum, middle, weightsX, weightsY.y);
    return addTentRow(middleSum, bottom, weightsX, weightsY.z);
  });

  // x -> visibility on a resident page
  // y -> 1 when the page is resident
  private sampleTexel = Fn<
    [
      corners: Node<"uvec4">,
      firstPage: Node<"uvec2">,
      texel: Node<"uvec2">,
      distance: Node<"float">,
    ],
    Node<"vec2">
  >(([corners, firstPage, texel, distance]) => {
    const texelPage = texel.div(SHADOW_PAGE_TEXELS);
    const page = getCornerPage(corners, firstPage, texelPage).toVar();
    const isResident = isPageResident(page).toVar();
    const slot = page.sub(uint(isResident));
    const pageTexel = texel.mod(SHADOW_PAGE_TEXELS);
    const visibility = this.layer.isTexelLit(slot, pageTexel, distance);
    const residency = float(isResident);
    return vec2(visibility.mul(residency), residency);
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
    const texelUv = vec2(texel).add(0.5).div(SHADOW_PAGE_TEXELS);
    const position = receiver.xy.floor().add(texelUv);
    const distance = getDistanceAt(receiver, slope, position);
    const biasedDistance = distance.sub(receiver.w);
    const visibility = this.layer
      .isTexelLit(slot, texel, biasedDistance)
      .toVar();
    // materialize the binary result before weighting to preserve tent rounding
    return float(uint(visibility));
  });
}

const getCornerPage = Fn<
  [corners: Node<"uvec4">, firstPage: Node<"uvec2">, page: Node<"uvec2">],
  Node<"uint">
>(([corners, firstPage, page]) => {
  const isFirstColumn = page.x.equal(firstPage.x);
  const isFirstRow = page.y.equal(firstPage.y);
  const top = isFirstColumn.select(corners.x, corners.y);
  const bottom = isFirstColumn.select(corners.z, corners.w);
  return isFirstRow.select(top, bottom);
});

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
