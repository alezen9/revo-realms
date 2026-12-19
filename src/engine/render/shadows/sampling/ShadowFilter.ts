import type { Node } from "three/webgpu";
import { float, Fn, If, uint, uvec2, uvec4, vec4 } from "three/tsl";
import { getSlotIndex, type ShadowPageCache } from "../pages/ShadowPageCache";
import { getPageCoordinate, getPageKey } from "../pages/ShadowClipmap";
import { SHADOW_PAGE_TEXELS, SHADOW_POOL_CAPACITY } from "../shadowConfig";
import { ShadowTexels } from "./ShadowTexels";

const DYNAMIC_SLOT_SHIFT = 16;
const BILINEAR_REACH_TEXELS = 1.5;

export class ShadowFilter {
  private readonly texels;

  constructor(private readonly staticLayer: ShadowPageCache) {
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

  // x -> visibility, y -> 1 when the page has casters, z -> blocker gap in meters
  filterSharpShadow = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">, level: Node<"uint">],
    Node<"vec4">
  >(([receiver, slope, level]) => {
    const coordinate = getPageCoordinate(receiver.xy).toVar();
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
      const pageRadius = float(0.5 + BILINEAR_REACH_TEXELS);
      const pageBounds = getFilterBounds(receiver.xy, pageRadius).toVar();
      const firstPage = getPageCoordinate(pageBounds.xy).toVar();
      const lastPage = getPageCoordinate(pageBounds.zw).toVar();
      const pages = this.lookupCornerPages(firstPage, lastPage, level).toVar();
      const { sampleBilinear } = this.texels;
      const sum = sampleBilinear(
        pages,
        firstPage,
        bounds.xy,
        receiver,
        slope,
      ).toVar();
      sum.addAssign(
        sampleBilinear(pages, firstPage, bounds.zy, receiver, slope),
      );
      sum.addAssign(
        sampleBilinear(pages, firstPage, bounds.xw, receiver, slope),
      );
      sum.addAssign(
        sampleBilinear(pages, firstPage, bounds.zw, receiver, slope),
      );
      visibility.assign(getTapAverage(sum));
    });
    const gap = float(0).toVar();
    If(hasCasters, () => {
      const centerPages = uvec4(center);
      const { sampleBlocker } = this.texels;
      const blocker = sampleBlocker(
        centerPages,
        coordinate,
        receiver.xy,
        receiver,
        slope,
      );
      gap.assign(blocker.x);
    });
    return vec4(visibility, float(hasCasters), gap, 0);
  });

  private hasPageCasters = Fn<[page: Node<"uint">], Node<"bool">>(([page]) => {
    return page.equal(0).or(this.staticLayer.hasCasters(getSlotIndex(page)));
  });

  private lookupCornerPages = Fn<
    [first: Node<"uvec2">, last: Node<"uvec2">, level: Node<"uint">],
    Node<"uvec4">
  >(([first, last, level]) => {
    const topLeft = this.lookupPage(first, level);
    const topRight = this.lookupPage(uvec2(last.x, first.y), level);
    const bottomLeft = this.lookupPage(uvec2(first.x, last.y), level);
    const bottomRight = this.lookupPage(last, level);
    return uvec4(topLeft, topRight, bottomLeft, bottomRight);
  });
}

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
