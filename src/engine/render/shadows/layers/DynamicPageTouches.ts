import type { Node, StorageBufferNode } from "three/webgpu";
import { Fn, If, Loop, storage, uvec2 } from "three/tsl";
import {
  createPageBits,
  hasPageBit,
  PAGE_WORD_COUNT,
  resetPageBits,
  setPageBit,
} from "../pages/pageRequests";
import {
  getPageKey,
  getRectangleArea,
  getWindowRectangle,
} from "../pages/ShadowClipmap";
import { SHADOW_LEVEL_COUNT } from "../shadowConfig";

export class DynamicPageTouches {
  private readonly attribute = createPageBits("Shadow dynamic page touches");
  readonly bits = storage(this.attribute, "uint", PAGE_WORD_COUNT).toAtomic();
  readonly resetNode = resetPageBits(this.bits)
    .compute(PAGE_WORD_COUNT)
    .setName("Shadow dynamic touch reset");

  constructor(private readonly requests: StorageBufferNode<"uint">) {}

  touch = Fn<[bounds: Node<"vec4">], void>(([bounds]) => {
    Loop({ start: 0, end: SHADOW_LEVEL_COUNT, type: "uint" }, ({ i }) => {
      const level = i.toVar();
      const rectangle = getWindowRectangle(bounds, level).toVar();
      const width = rectangle.z.sub(rectangle.x).add(1).toVar();
      const pageCount = getRectangleArea(rectangle);
      Loop({ start: 0, end: pageCount, type: "uint" }, ({ i: page }) => {
        const offset = uvec2(page.mod(width), page.div(width));
        const coordinate = rectangle.xy.add(offset);
        const key = getPageKey(level, coordinate).toVar();
        If(hasPageBit(this.requests, key), () => {
          setPageBit(this.bits, key);
        });
      });
    });
  }, "void");

  dispose() {
    this.resetNode.dispose();
    this.attribute.dispose();
  }
}
