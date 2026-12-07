import type { Node, UniformNode } from "three/webgpu";
import {
  cos,
  float,
  Fn,
  If,
  mix,
  sin,
  texture,
  uniform,
  uvec2,
  uvec4,
  vec2,
} from "three/tsl";
import { assets } from "../../../assets/Assets";
import { getSlotIndex, type ShadowLayer } from "../layers/ShadowLayer";
import {
  getPageCoordinate,
  getPageKey,
  getPageSize,
} from "../pages/ShadowClipmap";
import { SHADOW_PAGE_TEXELS } from "../shadowConfig";

const PENUMBRA_TAP_COUNT = 4;
const TENT_RADIUS_TEXELS = 0.51;
const GOLDEN_ANGLE = 2.399963;
const NOISE_SIZE = 512;
const SOFT_TAP_DIRECTIONS = [
  vec2(-0.5, -0.5),
  vec2(0.5, -0.5),
  vec2(-0.5, 0.5),
  vec2(0.5, 0.5),
];
const BLOCKER_DIRECTIONS = [
  vec2(0),
  vec2(-1, -1),
  vec2(1, -1),
  vec2(-1, 1),
  vec2(1, 1),
];

export class ShadowFilter {
  readonly uLightSize = uniform(0.02);

  constructor(
    private readonly staticLayer: ShadowLayer,
    private readonly dynamicLayer: ShadowLayer,
    readonly uMaxSoftness: UniformNode<"float", number>,
  ) {}

  // x -> static slot + 1 | dynamic slot + 1 << 16, yz -> page coordinate, w -> level
  lookupPage = Fn<
    [coordinate: Node<"uvec2">, level: Node<"uint">],
    Node<"uvec4">
  >(([coordinate, level]) => {
    const { staticLayer, dynamicLayer } = this;
    const key = getPageKey(level, coordinate).toVar();
    const entry = staticLayer.readTable.element(key).toVar();
    const staticSlot = staticLayer.findSlot(entry, key, coordinate);
    const dynamicSlot = dynamicLayer.findSlot(entry, key, coordinate);
    const slots = staticSlot.bitOr(dynamicSlot.shiftLeft(16));
    return uvec4(slots, coordinate, level);
  });

  isPageResident = Fn<[page: Node<"uvec4">], Node<"bool">>(([page]) =>
    page.x.bitAnd(0xffff).notEqual(0),
  );

  // x -> visibility, y -> has casters
  filterHardShadow = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">, level: Node<"uint">],
    Node<"vec2">
  >(([receiver, slope, level]) => {
    const coordinate = getPageCoordinate(receiver.xy);
    const center = this.lookupPage(coordinate, level).toVar();
    const hasCasters = this.hasPageCasters(center).toVar();
    const isTentAvailable = this.isTentAvailable(center, receiver).toVar();
    const texelPosition = receiver.xy.fract().mul(SHADOW_PAGE_TEXELS);
    const pageEnd = float(SHADOW_PAGE_TEXELS).sub(texelPosition);
    const edgeDistance = texelPosition.min(pageEnd);
    const nearestEdge = edgeDistance.x.min(edgeDistance.y);
    const searchRadius = this.uMaxSoftness.add(0.5);
    const searchesNeighbors = nearestEdge.lessThanEqual(searchRadius);
    const visibility = float(1).toVar();
    If(hasCasters.or(searchesNeighbors), () => {
      const radius = this.findPenumbraRadius(center, receiver, slope).toVar();
      const isTentRadius = radius.lessThanEqual(TENT_RADIUS_TEXELS);
      If(isTentAvailable.and(isTentRadius), () => {
        visibility.assign(this.sampleTent(center, receiver, slope));
      }).Else(() => {
        visibility.assign(
          this.sampleRotatedTaps(center, receiver, slope, radius),
        );
      });
    });
    return vec2(visibility, float(hasCasters));
  });

  // x -> visibility, y -> has casters
  filterSoftShadow = Fn<
    [receiver: Node<"vec4">, level: Node<"uint">],
    Node<"vec2">
  >(([receiver, level]) => {
    const slope = vec2(0);
    const coordinate = getPageCoordinate(receiver.xy);
    const center = this.lookupPage(coordinate, level).toVar();
    const hasCasters = this.hasPageCasters(center).toVar();
    const isTentAvailable = this.isTentAvailable(center, receiver).toVar();
    const visibility = float(1).toVar();
    If(isTentAvailable.and(hasCasters), () => {
      visibility.assign(this.sampleTent(center, receiver, slope));
    }).ElseIf(isTentAvailable.not(), () => {
      let sum: Node<"vec2"> = vec2(0);
      for (const direction of SOFT_TAP_DIRECTIONS) {
        const tap = this.filterTap(center, receiver, slope, direction);
        sum = sum.add(tap);
      }
      visibility.assign(getTapAverage(sum));
    });
    return vec2(visibility, float(hasCasters));
  });

  private lookupTapPage = Fn<
    [coordinate: Node<"uvec2">, center: Node<"uvec4">],
    Node<"uvec4">
  >(([coordinate, center]) => {
    const page = center.toVar();
    const isOtherX = coordinate.x.notEqual(center.y);
    const isOtherY = coordinate.y.notEqual(center.z);
    If(isOtherX.or(isOtherY), () => {
      page.assign(this.lookupPage(coordinate, center.w));
    });
    return page;
  });

  private hasPageCasters = Fn<[page: Node<"uvec4">], Node<"bool">>(([page]) => {
    const { staticLayer, dynamicLayer } = this;
    const staticSlot = page.x.bitAnd(0xffff).toVar();
    const dynamicSlot = page.x.shiftRight(16).toVar();
    const isMissing = staticSlot.equal(0);
    const staticIndex = getSlotIndex(staticSlot);
    const hasStaticCasters = staticLayer.hasCasters(staticIndex);
    const hasDynamicPage = dynamicSlot.greaterThan(0);
    const dynamicIndex = getSlotIndex(dynamicSlot);
    const hasDynamicCasters = hasDynamicPage.and(
      dynamicLayer.hasCasters(dynamicIndex),
    );
    return isMissing.or(hasStaticCasters).or(hasDynamicCasters);
  });

  private isTentAvailable = Fn<
    [center: Node<"uvec4">, receiver: Node<"vec4">],
    Node<"bool">
  >(([center, receiver]) => {
    const texelPosition = receiver.xy.fract().mul(SHADOW_PAGE_TEXELS);
    const origin = texelPosition.sub(1).floor();
    const isPastStart = origin.x.min(origin.y).greaterThanEqual(0);
    const lastOrigin = SHADOW_PAGE_TEXELS - 3;
    const isBeforeEnd = origin.x.max(origin.y).lessThanEqual(lastOrigin);
    return this.isPageResident(center).and(isPastStart).and(isBeforeEnd);
  });

  private compareTexel = Fn<
    [page: Node<"uvec4">, texel: Node<"uvec2">, distance: Node<"float">],
    Node<"float">
  >(([page, texel, distance]) => {
    const { staticLayer, dynamicLayer } = this;
    const staticSlot = page.x.bitAnd(0xffff).sub(1);
    const dynamicSlot = page.x.shiftRight(16).toVar();
    const visibility = staticLayer.isTexelLit(staticSlot, texel, distance);
    const result = visibility.toVar();
    const hasDynamicPage = dynamicSlot.greaterThan(0);
    If(hasDynamicPage.and(result.greaterThan(0)), () => {
      const dynamicIndex = dynamicSlot.sub(1);
      result.assign(dynamicLayer.isTexelLit(dynamicIndex, texel, distance));
    });
    return result;
  });

  // x -> visibility, y -> 1 when the tap page is resident
  private filterTap = Fn<
    [
      center: Node<"uvec4">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
      offset: Node<"vec2">,
    ],
    Node<"vec2">
  >(([center, receiver, slope, offset]) => {
    const pageOffset = offset.div(SHADOW_PAGE_TEXELS);
    const pagePosition = receiver.xy.add(pageOffset).toVar();
    const coordinate = getPageCoordinate(pagePosition).toVar();
    const page = this.lookupTapPage(coordinate, center).toVar();
    const isResident = this.isPageResident(page).toVar();
    const visibility = float(0).toVar();
    If(isResident, () => {
      const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
      const position = pageTexel.sub(0.5);
      const origin = position.floor().toVar();
      const fraction = position.sub(origin).toVar();
      const lastTexel = SHADOW_PAGE_TEXELS - 1;
      const first = uvec2(origin.clamp(0, lastTexel)).toVar();
      const last = uvec2(origin.add(1).clamp(0, lastTexel)).toVar();
      const distance = getDistanceAt(receiver, slope, pagePosition);
      const biasedDistance = distance.sub(receiver.w).toVar();
      const topRightTexel = uvec2(last.x, first.y);
      const bottomLeftTexel = uvec2(first.x, last.y);
      const topLeft = this.compareTexel(page, first, biasedDistance);
      const topRight = this.compareTexel(page, topRightTexel, biasedDistance);
      const bottomLeft = this.compareTexel(
        page,
        bottomLeftTexel,
        biasedDistance,
      );
      const bottomRight = this.compareTexel(page, last, biasedDistance);
      const top = mix(topLeft, topRight, fraction.x);
      const bottom = mix(bottomLeft, bottomRight, fraction.x);
      visibility.assign(mix(top, bottom, fraction.y));
    });
    return vec2(visibility, float(isResident));
  });

  private sampleTent = Fn<
    [center: Node<"uvec4">, receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([center, receiver, slope]) => {
    const pageUv = receiver.xy.fract().toVar();
    const position = pageUv.mul(SHADOW_PAGE_TEXELS).sub(1);
    const origin = position.floor().toVar();
    const fraction = position.sub(origin).toVar();
    const base = uvec2(origin).toVar();
    const pageStart = receiver.xy.floor().toVar();
    const weightsX = [
      float(1).sub(fraction.x).mul(0.5),
      float(0.5),
      fraction.x.mul(0.5),
    ];
    const weightsY = [
      float(1).sub(fraction.y).mul(0.5),
      float(0.5),
      fraction.y.mul(0.5),
    ];
    let visibility: Node<"float"> = float(0);
    for (let tapIndex = 0; tapIndex < 9; tapIndex++) {
      const column = tapIndex % 3;
      const row = Math.floor(tapIndex / 3);
      const texel = base.add(uvec2(column, row)).toVar();
      const texelUv = vec2(texel).add(0.5).div(SHADOW_PAGE_TEXELS);
      const texelPosition = pageStart.add(texelUv);
      const distance = getDistanceAt(receiver, slope, texelPosition);
      const biasedDistance = distance.sub(receiver.w);
      const comparison = this.compareTexel(center, texel, biasedDistance);
      const weight = weightsX[column].mul(weightsY[row]);
      visibility = visibility.add(comparison.mul(weight));
    }
    return visibility;
  });

  private sampleRotatedTaps = Fn<
    [
      center: Node<"uvec4">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
      radius: Node<"float">,
    ],
    Node<"float">
  >(([center, receiver, slope, radius]) => {
    // noise per shadow texel, so the rotation stays fixed in the world
    const texelPosition = receiver.xy.mul(SHADOW_PAGE_TEXELS);
    const noiseTexel = getPageCoordinate(texelPosition).mod(NOISE_SIZE);
    const noise = texture(assets.resources.noise).load(noiseTexel).b;
    const rotation = noise.mul(Math.PI * 2).toVar();
    const rotationCos = cos(rotation).toVar();
    const rotationSin = sin(rotation).toVar();
    let sum: Node<"vec2"> = vec2(0);
    for (let tapIndex = 0; tapIndex < PENUMBRA_TAP_COUNT; tapIndex++) {
      const angle = tapIndex * GOLDEN_ANGLE;
      const axisX = vec2(Math.cos(angle), Math.sin(angle));
      const axisY = vec2(-Math.sin(angle), Math.cos(angle));
      const rotatedX = axisX.mul(rotationCos);
      const rotatedY = axisY.mul(rotationSin);
      const direction = rotatedX.add(rotatedY);
      const tapRadius = Math.sqrt((tapIndex + 0.5) / PENUMBRA_TAP_COUNT);
      const offset = direction.mul(radius).mul(tapRadius);
      const tap = this.filterTap(center, receiver, slope, offset);
      sum = sum.add(tap);
    }
    return getTapAverage(sum);
  });

  private findPenumbraRadius = Fn<
    [center: Node<"uvec4">, receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([center, receiver, slope]) => {
    const { staticLayer, dynamicLayer, uMaxSoftness, uLightSize } = this;
    const minimumGap = receiver.w.mul(2).toVar();
    const distanceSum = float(0).toVar();
    const count = float(0).toVar();
    for (const direction of BLOCKER_DIRECTIONS) {
      const offset = direction.mul(uMaxSoftness).div(SHADOW_PAGE_TEXELS);
      const pagePosition = receiver.xy.add(offset).toVar();
      const coordinate = getPageCoordinate(pagePosition).toVar();
      const page = this.lookupTapPage(coordinate, center).toVar();
      If(this.isPageResident(page), () => {
        const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
        const clampedTexel = pageTexel.clamp(0, SHADOW_PAGE_TEXELS - 1);
        const texel = uvec2(clampedTexel).toVar();
        const distance = getDistanceAt(receiver, slope, pagePosition).toVar();
        const staticSlot = page.x.bitAnd(0xffff).sub(1);
        const dynamicSlot = page.x.shiftRight(16).toVar();
        const gap = staticLayer
          .getBlockerGap(staticSlot, texel, distance, minimumGap)
          .toVar();
        If(dynamicSlot.greaterThan(0), () => {
          const dynamicIndex = dynamicSlot.sub(1);
          const dynamicGap = dynamicLayer.getBlockerGap(
            dynamicIndex,
            texel,
            distance,
            minimumGap,
          );
          gap.assign(gap.max(dynamicGap));
        });
        distanceSum.addAssign(gap);
        count.addAssign(float(gap.greaterThan(0)));
      });
    }
    const texelMeters = getPageSize(center.w).div(SHADOW_PAGE_TEXELS);
    const averageGap = distanceSum.div(count.max(1));
    const radius = averageGap.mul(uLightSize).div(texelMeters);
    return radius.min(uMaxSoftness);
  });
}

const getDistanceAt = Fn<
  [receiver: Node<"vec4">, slope: Node<"vec2">, pagePosition: Node<"vec2">],
  Node<"float">
>(([receiver, slope, pagePosition]) => {
  const pageOffset = pagePosition.sub(receiver.xy);
  return receiver.z.add(slope.dot(pageOffset));
});

const getTapAverage = Fn<[taps: Node<"vec2">], Node<"float">>(([taps]) => {
  const average = taps.x.div(taps.y.max(0.001));
  return taps.y.greaterThan(0).select(average, float(1));
});
