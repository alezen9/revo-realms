import type { ArrayNode, Node, UniformNode } from "three/webgpu";
import {
  array,
  cos,
  float,
  Fn,
  If,
  sin,
  texture,
  uint,
  uniform,
  uvec2,
  uvec4,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { assets } from "../../../assets/Assets";
import { getSlotIndex, type ShadowPageCache } from "../pages/ShadowPageCache";
import {
  getPageCoordinate,
  getPageKey,
  getPageSize,
} from "../pages/ShadowClipmap";
import { SHADOW_PAGE_TEXELS, SHADOW_POOL_CAPACITY } from "../shadowConfig";
import { ShadowTexels } from "./ShadowTexels";

const PENUMBRA_TAP_COUNT = 8;
const DYNAMIC_SLOT_SHIFT = 16;
const TENT_RADIUS_TEXELS = 0.51;
const GOLDEN_ANGLE = 2.399963;
const NOISE_SIZE = 512;

export class ShadowFilter {
  readonly uLightSize = uniform(0.02);

  private readonly texels;

  constructor(
    private readonly staticLayer: ShadowPageCache,
    readonly uMaxSoftness: UniformNode<"float", number>,
  ) {
    this.texels = new ShadowTexels(staticLayer);
  }

  lookupPage = Fn<
    [coordinate: Node<"uvec2">, level: Node<"uint">],
    Node<"uint">
  >(([coordinate, level]) => {
    const { staticLayer } = this;
    const key = getPageKey(level, coordinate).toVar();
    const entry = staticLayer.readTable.element(key).toVar();
    const staticSlot = staticLayer.findSlot(entry, key, coordinate);
    const dynamicSlot = entry.shiftRight(DYNAMIC_SLOT_SHIFT);
    const slot = dynamicSlot
      .greaterThan(0)
      .select(dynamicSlot.add(SHADOW_POOL_CAPACITY), staticSlot);
    return staticSlot.equal(0).select(uint(0), slot);
  });

  filterHardShadow = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">, level: Node<"uint">],
    Node<"float">
  >(([receiver, slope, level]) => {
    const coordinate = getPageCoordinate(receiver.xy);
    const center = this.lookupPage(coordinate, level).toVar();
    const hasCasters = this.hasPageCasters(center);
    const texelPosition = receiver.xy.fract().mul(SHADOW_PAGE_TEXELS);
    const pageEnd = float(SHADOW_PAGE_TEXELS).sub(texelPosition);
    const edgeDistance = texelPosition.min(pageEnd);
    const nearestEdge = edgeDistance.x.min(edgeDistance.y);
    const searchRadius = this.uMaxSoftness.add(0.5);
    const searchesNeighbors = nearestEdge.lessThanEqual(searchRadius);
    const visibility = float(1).toVar();
    If(hasCasters.or(searchesNeighbors), () => {
      visibility.assign(this.filterPenumbra(center, receiver, slope, level));
    });
    return visibility;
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
    const isTentAvailable = this.texels
      .isTentAvailable(center, receiver)
      .toVar();
    const visibility = float(1).toVar();
    If(isTentAvailable.and(hasCasters), () => {
      visibility.assign(this.texels.sampleTent(center, receiver, slope));
    }).ElseIf(isTentAvailable.not(), () => {
      const bounds = getFilterBounds(receiver.xy, float(0.5)).toVar();
      const pages = this.lookupCornerPages(bounds, level).toVar();
      const { sampleBilinear } = this.texels;
      const sum = sampleBilinear(pages.x, bounds.xy, receiver, slope).toVar();
      sum.addAssign(sampleBilinear(pages.y, bounds.zy, receiver, slope));
      sum.addAssign(sampleBilinear(pages.z, bounds.xw, receiver, slope));
      sum.addAssign(sampleBilinear(pages.w, bounds.zw, receiver, slope));
      visibility.assign(getTapAverage(sum));
    });
    return vec2(visibility, float(hasCasters));
  });

  private hasPageCasters = Fn<[page: Node<"uint">], Node<"bool">>(([page]) => {
    return page.equal(0).or(this.staticLayer.hasCasters(getSlotIndex(page)));
  });

  private lookupCornerPages = Fn<
    [bounds: Node<"vec4">, level: Node<"uint">],
    Node<"uvec4">
  >(([bounds, level]) => {
    const first = getPageCoordinate(bounds.xy).toVar();
    const last = getPageCoordinate(bounds.zw).toVar();
    const topLeft = this.lookupPage(first, level);
    const topRight = this.lookupPage(uvec2(last.x, first.y), level);
    const bottomLeft = this.lookupPage(uvec2(first.x, last.y), level);
    const bottomRight = this.lookupPage(last, level);
    return uvec4(topLeft, topRight, bottomLeft, bottomRight);
  });

  private filterPenumbra = Fn<
    [
      center: Node<"uint">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
      level: Node<"uint">,
    ],
    Node<"float">
  >(([center, receiver, slope, level]) => {
    const bounds = getFilterBounds(receiver.xy, this.uMaxSoftness).toVar();
    const pages = this.lookupCornerPages(bounds, level).toVar();
    const { texels } = this;
    const { sampleBlocker, sampleBilinear } = texels;
    const centerBlocker = sampleBlocker(center, receiver.xy, receiver, slope);
    const blockers = centerBlocker.toVar();
    blockers.addAssign(sampleBlocker(pages.x, bounds.xy, receiver, slope));
    blockers.addAssign(sampleBlocker(pages.y, bounds.zy, receiver, slope));
    blockers.addAssign(sampleBlocker(pages.z, bounds.xw, receiver, slope));
    blockers.addAssign(sampleBlocker(pages.w, bounds.zw, receiver, slope));

    const totalGap = blockers.x;
    const blockerCount = blockers.y;
    const averageGap = totalGap.div(blockerCount.max(1));
    const texelMeters = getPageSize(level).div(SHADOW_PAGE_TEXELS);
    const penumbra = averageGap.mul(this.uLightSize).div(texelMeters);
    const radius = penumbra.min(this.uMaxSoftness).toVar();

    const canUseTent = texels.isTentAvailable(center, receiver);
    const isTentRadius = radius.lessThanEqual(TENT_RADIUS_TEXELS);
    const visibility = float(1).toVar();
    If(canUseTent.and(isTentRadius), () => {
      visibility.assign(texels.sampleTent(center, receiver, slope));
    })
      .ElseIf(radius.equal(0), () => {
        const tap = sampleBilinear(center, receiver.xy, receiver, slope);
        visibility.assign(getTapAverage(tap));
      })
      .Else(() => {
        const origin = bounds.xy.floor().toVar();
        const corners = array([pages.x, pages.y, pages.z, pages.w]);
        const disk = getDisk(receiver.xy, radius).toVar();
        const sum = sumDiskTaps(texels, corners, origin, receiver, slope, disk);
        visibility.assign(getTapAverage(sum));
      });
    return visibility;
  });
}

type DiskInputs = [
  texels: ShadowTexels,
  corners: ArrayNode<"uint">,
  origin: Node<"vec2">,
  receiver: Node<"vec4">,
  slope: Node<"vec2">,
  disk: Node<"vec3">,
];

let sumDiskTaps = Fn<DiskInputs, Node<"vec2">>(() => vec2(0).toVar());

for (let index = 0; index < PENUMBRA_TAP_COUNT; index++) {
  const angle = index * GOLDEN_ANGLE;
  const radius = Math.sqrt((index + 0.5) / PENUMBRA_TAP_COUNT);
  const tap = vec3(Math.cos(angle), Math.sin(angle), radius);
  const sumPreviousTaps = sumDiskTaps;

  sumDiskTaps = Fn<DiskInputs, Node<"vec2">>((inputs) => {
    const [texels, corners, origin, receiver, slope, disk] = inputs;
    const sum = sumPreviousTaps(...inputs);
    const position = getTapPosition(receiver.xy, disk, tap).toVar();

    // the filter diameter fits within one page, so the corners cover every tap
    const cell = uvec2(position.floor().sub(origin));
    const cornerIndex = cell.y.mul(2).add(cell.x);
    const page = corners.element(cornerIndex).toVar();
    const sample = texels.sampleBilinear(page, position, receiver, slope);
    return sum.add(sample);
  });
}

const getDisk = Fn<
  [position: Node<"vec2">, radius: Node<"float">],
  Node<"vec3">
>(([position, radius]) => {
  const texelPosition = position.mul(SHADOW_PAGE_TEXELS);
  const noiseTexel = getPageCoordinate(texelPosition).mod(NOISE_SIZE);
  const noise = texture(assets.resources.noise).load(noiseTexel).b;
  const rotation = noise.mul(Math.PI * 2).toVar();
  return vec3(cos(rotation), sin(rotation), radius);
});

const getTapPosition = Fn<
  [center: Node<"vec2">, disk: Node<"vec3">, tap: Node<"vec3">],
  Node<"vec2">
>(([center, disk, tap]) => {
  const rotation = disk.xy;
  const radius = disk.z;
  const direction = tap.xy;
  const perpendicular = vec2(direction.y.negate(), direction.x);
  const rotatedX = direction.mul(rotation.x);
  const rotatedY = perpendicular.mul(rotation.y);
  const rotated = rotatedX.add(rotatedY);
  const offset = rotated.mul(radius).mul(tap.z);
  return center.add(offset.div(SHADOW_PAGE_TEXELS));
});

const getFilterBounds = Fn<
  [position: Node<"vec2">, radius: Node<"float">],
  Node<"vec4">
>(([position, radius]) => {
  const extent = radius.div(SHADOW_PAGE_TEXELS);
  return vec4(position.sub(extent), position.add(extent));
});

const getTapAverage = Fn<[sum: Node<"vec2">], Node<"float">>(([sum]) => {
  const average = sum.x.div(sum.y.max(1));
  return sum.y.greaterThan(0).select(average, float(1));
});
