import type { Node, UniformNode } from "three/webgpu";
import {
  Fn,
  If,
  cos,
  float,
  interleavedGradientNoise,
  mix,
  screenCoordinate,
  sin,
  uvec2,
  vec2,
} from "three/tsl";
import { getPageCoordinate, getPageKey } from "../pages/ShadowClipmap";
import type { ShadowPages } from "../pages/ShadowPages";
import type { ShadowPool } from "../raster/ShadowPool";
import { SHADOW_PAGE_TEXELS } from "../shadowConfig";

type FloatNode = Node<"float">;
type Vec2Node = Node<"vec2">;
type UintNode = Node<"uint">;
type PageCoordinate = Node<"uvec2">;

export type ShadowFilter = {
  lightSize: UniformNode<"float", number>;
  maxSoftness: UniformNode<"float", number>;
};

export type ShadowSources = {
  pages: ShadowPages;
  staticPool: ShadowPool;
  dynamicPool: ShadowPool;
};

export type ShadowReceiver = {
  pagePosition: Vec2Node;
  lightDistance: FloatNode;
  texelMeters: FloatNode;
  distancePerPage: Vec2Node;
};

const PENUMBRA_TAP_COUNT = 4;
const TENT_RADIUS_TEXELS = 0.51;
const GOLDEN_ANGLE = 2.399963;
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

export const lookupShadowPage = (
  pages: ShadowPages,
  coordinate: PageCoordinate,
  clipmapIndex: UintNode,
) => {
  const page = pages.resolvePage(
    getPageKey(clipmapIndex, coordinate),
    coordinate,
  );
  return {
    coordinate,
    slot: page.slot.toVar(),
    isResident: page.isResident.toVar(),
    hasDynamic: page.hasDynamic.toVar(),
    dynamicSlot: page.dynamicSlot.toVar(),
  };
};

type ShadowPage = ReturnType<typeof lookupShadowPage>;

const lookupTapPage = (
  pages: ShadowPages,
  coordinate: PageCoordinate,
  clipmapIndex: UintNode,
  center: ShadowPage,
) => {
  const slot = center.slot.toVar();
  const dynamicSlot = center.dynamicSlot.toVar();
  const isResident = center.isResident.toVar();
  const hasDynamic = center.hasDynamic.toVar();
  If(
    coordinate.x
      .notEqual(center.coordinate.x)
      .or(coordinate.y.notEqual(center.coordinate.y)),
    () => {
      const page = lookupShadowPage(pages, coordinate, clipmapIndex);
      slot.assign(page.slot);
      dynamicSlot.assign(page.dynamicSlot);
      isResident.assign(page.isResident);
      hasDynamic.assign(page.hasDynamic);
    },
  );
  return { coordinate, slot, dynamicSlot, isResident, hasDynamic };
};

type ShadowQuery = {
  sources: ShadowSources;
  center: ShadowPage;
  clipmapIndex: UintNode;
  receiver: ShadowReceiver;
  biasMeters: FloatNode;
};

const getReceiverBias = Fn<[receiver: ShadowReceiver], FloatNode>(
  ([receiver]) => {
    const texelBias = receiver.texelMeters.mul(3);
    const slopeBias = receiver.distancePerPage.length().div(SHADOW_PAGE_TEXELS);
    return texelBias.add(slopeBias);
  },
);

const getDistanceAt = Fn<
  [receiver: ShadowReceiver, pagePosition: Vec2Node],
  FloatNode
>(([receiver, pagePosition]) => {
  const pageOffset = pagePosition.sub(receiver.pagePosition);
  return receiver.lightDistance.add(receiver.distancePerPage.dot(pageOffset));
});

const isTexelLit = Fn<
  [
    pool: ShadowPool,
    slot: UintNode,
    texel: PageCoordinate,
    distance: FloatNode,
    bias: FloatNode,
  ],
  FloatNode
>(([pool, slot, texel, distance, bias]) => {
  const range = pool.maximumDistance.sub(pool.minimumDistance);
  const depth = distance.sub(bias).sub(pool.minimumDistance).div(range).min(1);
  return float(depth.lessThanEqual(pool.loadDepth(slot, texel)));
});

const getBlockerGap = Fn<
  [
    pool: ShadowPool,
    slot: UintNode,
    texel: PageCoordinate,
    distance: FloatNode,
    minimumGap: FloatNode,
  ],
  FloatNode
>(([pool, slot, texel, distance, minimumGap]) => {
  const depth = pool.loadDepth(slot, texel);
  const range = pool.maximumDistance.sub(pool.minimumDistance);
  const blockerDistance = depth.mul(range).add(pool.minimumDistance);
  const gap = distance.sub(blockerDistance);
  return depth
    .lessThan(1)
    .and(gap.greaterThan(minimumGap))
    .select(gap, float(0));
});

const compareTexel = Fn<
  [
    sources: ShadowSources,
    page: ShadowPage,
    texel: PageCoordinate,
    distance: FloatNode,
    biasMeters: FloatNode,
  ],
  FloatNode
>(([sources, page, texel, distance, biasMeters]) => {
  const { staticPool, dynamicPool } = sources;
  const visibility = isTexelLit(
    staticPool,
    page.slot,
    texel,
    distance,
    biasMeters,
  ).toVar();
  If(page.hasDynamic.and(visibility.greaterThan(0)), () => {
    visibility.assign(
      isTexelLit(dynamicPool, page.dynamicSlot, texel, distance, biasMeters),
    );
  });
  return visibility;
});

const filterTap = Fn<[query: ShadowQuery, offset: Vec2Node], Vec2Node>(
  ([{ sources, center, clipmapIndex, receiver, biasMeters }, offset]) => {
    const pagePosition = receiver.pagePosition
      .add(offset.div(SHADOW_PAGE_TEXELS))
      .toVar();
    const coordinate = getPageCoordinate(pagePosition).toVar();
    const page = lookupTapPage(sources.pages, coordinate, clipmapIndex, center);
    const visibility = float(0).toVar();
    If(page.isResident, () => {
      const position = pagePosition.fract().mul(SHADOW_PAGE_TEXELS).sub(0.5);
      const origin = position.floor().toVar();
      const fraction = position.sub(origin).toVar();
      const first = uvec2(origin.clamp(0, SHADOW_PAGE_TEXELS - 1)).toVar();
      const last = uvec2(
        origin.add(1).clamp(0, SHADOW_PAGE_TEXELS - 1),
      ).toVar();
      const distance = getDistanceAt(receiver, pagePosition).toVar();
      const topLeft = compareTexel(sources, page, first, distance, biasMeters);
      const topRight = compareTexel(
        sources,
        page,
        uvec2(last.x, first.y),
        distance,
        biasMeters,
      );
      const bottomLeft = compareTexel(
        sources,
        page,
        uvec2(first.x, last.y),
        distance,
        biasMeters,
      );
      const bottomRight = compareTexel(
        sources,
        page,
        last,
        distance,
        biasMeters,
      );
      visibility.assign(
        mix(
          mix(topLeft, topRight, fraction.x),
          mix(bottomLeft, bottomRight, fraction.x),
          fraction.y,
        ),
      );
    });
    return vec2(visibility, float(page.isResident));
  },
);

const sampleTent = Fn<[query: ShadowQuery], FloatNode>(
  ([{ sources, center, receiver, biasMeters }]) => {
    const pageUv = receiver.pagePosition.fract().toVar();
    const position = pageUv.mul(SHADOW_PAGE_TEXELS).sub(1);
    const origin = position.floor().toVar();
    const fraction = position.sub(origin).toVar();
    const base = uvec2(origin).toVar();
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
    let visibility: FloatNode = float(0);
    for (let tapIndex = 0; tapIndex < 9; tapIndex++) {
      const column = tapIndex % 3;
      const row = Math.floor(tapIndex / 3);
      const texel = base.add(uvec2(column, row)).toVar();
      const texelUv = vec2(texel).add(0.5).div(SHADOW_PAGE_TEXELS);
      const distance = getDistanceAt(
        receiver,
        receiver.pagePosition.floor().add(texelUv),
      );
      const comparison = compareTexel(
        sources,
        center,
        texel,
        distance,
        biasMeters,
      );
      visibility = visibility.add(
        comparison.mul(weightsX[column].mul(weightsY[row])),
      );
    }
    return visibility;
  },
);

const findPenumbraRadius = Fn<
  [query: ShadowQuery, filter: ShadowFilter],
  FloatNode
>(([{ sources, center, clipmapIndex, receiver, biasMeters }, filter]) => {
  const distanceSum = float(0).toVar();
  const count = float(0).toVar();
  for (const direction of BLOCKER_DIRECTIONS) {
    const offset = direction.mul(filter.maxSoftness).div(SHADOW_PAGE_TEXELS);
    const pagePosition = receiver.pagePosition.add(offset).toVar();
    const coordinate = getPageCoordinate(pagePosition).toVar();
    const page = lookupTapPage(sources.pages, coordinate, clipmapIndex, center);
    If(page.isResident, () => {
      const texel = uvec2(
        pagePosition
          .fract()
          .mul(SHADOW_PAGE_TEXELS)
          .clamp(0, SHADOW_PAGE_TEXELS - 1),
      ).toVar();
      const distance = getDistanceAt(receiver, pagePosition).toVar();
      const gap = getBlockerGap(
        sources.staticPool,
        page.slot,
        texel,
        distance,
        biasMeters.mul(2),
      ).toVar();
      If(page.hasDynamic, () => {
        gap.assign(
          gap.max(
            getBlockerGap(
              sources.dynamicPool,
              page.dynamicSlot,
              texel,
              distance,
              biasMeters.mul(2),
            ),
          ),
        );
      });
      distanceSum.addAssign(gap);
      count.addAssign(float(gap.greaterThan(0)));
    });
  }
  return distanceSum
    .div(count.max(1))
    .mul(filter.lightSize)
    .div(receiver.texelMeters)
    .min(filter.maxSoftness);
});

export const filterShadow = Fn<
  [
    sources: ShadowSources,
    filter: ShadowFilter,
    receiver: ShadowReceiver,
    clipmapIndex: UintNode,
    options: { isSoftReceiver: boolean },
  ],
  Vec2Node
>(([sources, filter, receiver, clipmapIndex, { isSoftReceiver }]) => {
  const centerCoordinate = getPageCoordinate(receiver.pagePosition).toVar();
  const center = lookupShadowPage(
    sources.pages,
    centerCoordinate,
    clipmapIndex,
  );
  const hasCasters = center.isResident
    .not()
    .or(sources.staticPool.hasCasters(center.slot))
    .or(
      center.hasDynamic.and(sources.dynamicPool.hasCasters(center.dynamicSlot)),
    )
    .toVar();
  const origin = receiver.pagePosition
    .fract()
    .mul(SHADOW_PAGE_TEXELS)
    .sub(1)
    .floor();
  const isTentAvailable = center.isResident
    .and(origin.x.min(origin.y).greaterThanEqual(0))
    .and(origin.x.max(origin.y).lessThanEqual(SHADOW_PAGE_TEXELS - 3))
    .toVar();
  const biasMeters = getReceiverBias(receiver).toVar();
  const query = { sources, center, clipmapIndex, receiver, biasMeters };
  const visibility = float(1).toVar();
  if (isSoftReceiver) {
    If(isTentAvailable.and(hasCasters), () => {
      visibility.assign(sampleTent(query));
    }).ElseIf(isTentAvailable.not(), () => {
      let sum: Vec2Node = vec2(0);
      for (const direction of SOFT_TAP_DIRECTIONS) {
        sum = sum.add(filterTap(query, direction));
      }
      const taps = sum.toVar();
      visibility.assign(
        taps.y.greaterThan(0).select(taps.x.div(taps.y.max(0.001)), float(1)),
      );
    });
  } else {
    const texelPosition = receiver.pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
    const edgeDistance = texelPosition.min(
      float(SHADOW_PAGE_TEXELS).sub(texelPosition),
    );
    const searchesNeighbors = edgeDistance.x
      .min(edgeDistance.y)
      .lessThanEqual(filter.maxSoftness.add(0.5));
    If(hasCasters.or(searchesNeighbors), () => {
      const radius = findPenumbraRadius(query, filter).toVar();
      If(isTentAvailable.and(radius.lessThanEqual(TENT_RADIUS_TEXELS)), () => {
        visibility.assign(sampleTent(query));
      }).Else(() => {
        const rotation = interleavedGradientNoise(screenCoordinate.xy).mul(
          Math.PI * 2,
        );
        const rotationCos = cos(rotation).toVar();
        const rotationSin = sin(rotation).toVar();
        let sum: Vec2Node = vec2(0);
        for (let tapIndex = 0; tapIndex < PENUMBRA_TAP_COUNT; tapIndex++) {
          const angle = tapIndex * GOLDEN_ANGLE;
          const axisX = vec2(Math.cos(angle), Math.sin(angle));
          const axisY = vec2(-Math.sin(angle), Math.cos(angle));
          const direction = axisX.mul(rotationCos).add(axisY.mul(rotationSin));
          const offset = direction
            .mul(radius)
            .mul(Math.sqrt((tapIndex + 0.5) / PENUMBRA_TAP_COUNT));
          sum = sum.add(filterTap(query, offset));
        }
        const taps = sum.toVar();
        visibility.assign(
          taps.y.greaterThan(0).select(taps.x.div(taps.y.max(0.001)), float(1)),
        );
      });
    });
  }
  return vec2(visibility, float(hasCasters));
});
