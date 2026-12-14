import type { Node } from "three/webgpu";
import { float, Fn, mix, uint, uvec2, vec2, vec3 } from "three/tsl";
import { getSlotIndex, type ShadowLayer } from "../layers/ShadowLayer";
import { SHADOW_PAGE_TEXELS } from "../shadowConfig";

const LAST_TEXEL = SHADOW_PAGE_TEXELS - 1;
const TENT_WIDTH = 3;

type SampleInput = [
  page: Node<"uint">,
  position: Node<"vec2">,
  receiver: Node<"vec4">,
  slope: Node<"vec2">,
];

export class ShadowTexels {
  constructor(private readonly layer: ShadowLayer) {}

  sampleBlocker = Fn<SampleInput, Node<"vec2">>(
    ([page, position, receiver, slope]) => {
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

  // x -> visibility, y -> 1 when the tap page is resident
  sampleBilinear = Fn<SampleInput, Node<"vec2">>(
    ([page, pagePosition, receiver, slope]) => {
      const isResident = isPageResident(page).toVar();
      const slot = page.sub(uint(isResident)).toVar();
      const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
      const position = pageTexel.sub(0.5);
      const origin = position.floor().toVar();
      const fraction = position.sub(origin).toVar();
      const first = uvec2(origin.clamp(0, LAST_TEXEL)).toVar();
      const last = uvec2(origin.add(1).clamp(0, LAST_TEXEL)).toVar();
      const distance = getDistanceAt(receiver, slope, pagePosition);
      // round the bias before normalization so depth ties survive shader optimization
      const biasedDistance = distance
        .sub(receiver.w)
        .max(this.layer.pool.uMinimumDistance)
        .toVar();
      const topRightTexel = uvec2(last.x, first.y);
      const bottomLeftTexel = uvec2(first.x, last.y);
      const { isTexelLit } = this.layer;
      const topLeft = isTexelLit(slot, first, biasedDistance);
      const topRight = isTexelLit(slot, topRightTexel, biasedDistance);
      const bottomLeft = isTexelLit(slot, bottomLeftTexel, biasedDistance);
      const bottomRight = isTexelLit(slot, last, biasedDistance);
      const top = mix(topLeft, topRight, fraction.x);
      const bottom = mix(bottomLeft, bottomRight, fraction.x);
      const visibility = mix(top, bottom, fraction.y);
      return vec2(isResident.select(visibility, float(0)), float(isResident));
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

const getDistanceAt = Fn<
  [receiver: Node<"vec4">, slope: Node<"vec2">, pagePosition: Node<"vec2">],
  Node<"float">
>(([receiver, slope, pagePosition]) => {
  const pageOffset = pagePosition.sub(receiver.xy);
  return receiver.z.add(slope.dot(pageOffset));
});

export const isPageResident = Fn<[page: Node<"uint">], Node<"bool">>(([page]) =>
  page.notEqual(0),
);
