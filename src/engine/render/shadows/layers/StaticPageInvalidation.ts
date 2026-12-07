import type { Box3 } from "three";
import { StorageBufferAttribute } from "three/webgpu";
import {
  Break,
  Fn,
  If,
  instanceIndex,
  Loop,
  storage,
  uint,
  uniform,
} from "three/tsl";
import {
  EMPTY_PAGE_RANGE,
  getWindowCenter,
  growPageRanges,
  isPageInWindow,
} from "../pages/ShadowClipmap";
import { SHADOW_LEVEL_COUNT, SHADOW_PAGES_PER_LEVEL } from "../shadowConfig";
import type { ShadowLayer } from "./ShadowLayer";

const MAX_INVALIDATION_BOXES = 512;
const RECTANGLE_COUNT = MAX_INVALIDATION_BOXES * SHADOW_LEVEL_COUNT;

export class StaticPageInvalidation {
  // per box and level: xy -> first page, zw -> last page
  private readonly ranges = new Uint32Array(RECTANGLE_COUNT * 4);
  private readonly attribute = new StorageBufferAttribute(this.ranges, 4);
  private readonly rectangles = storage(
    this.attribute,
    "uvec4",
    RECTANGLE_COUNT,
  ).toReadOnly();
  private readonly uCount = uniform(0, "uint");
  readonly node;

  constructor(private readonly layer: ShadowLayer) {
    this.attribute.name = "Shadow static invalidation";
    this.node = this.invalidate()
      .compute(layer.capacity)
      .setName("Shadow static invalidation");
  }

  update(boxes: readonly Box3[]) {
    const count = Math.min(boxes.length, MAX_INVALIDATION_BOXES);
    this.uCount.value = count;
    if (count === 0) return;
    for (let range = 0; range < count * SHADOW_LEVEL_COUNT; range++)
      this.ranges.set(EMPTY_PAGE_RANGE, range * 4);
    for (let index = 0; index < boxes.length; index++) {
      const offset = Math.min(index, count - 1) * SHADOW_LEVEL_COUNT * 4;
      growPageRanges(this.ranges, offset, boxes[index]);
    }
    this.attribute.needsUpdate = true;
  }

  dispose() {
    this.node.dispose();
    this.attribute.dispose();
  }

  private invalidate = Fn(() => {
    const { records, uGeneration } = this.layer;
    const slot = records.element(instanceIndex);
    const record = slot.toVar();
    If(record.w.equal(uGeneration), () => {
      const level = record.z.div(SHADOW_PAGES_PER_LEVEL).toVar();
      const center = getWindowCenter(level);
      const isInvalid = isPageInWindow(record.xy, center).not().toVar();
      Loop({ start: 0, end: this.uCount, type: "uint" }, ({ i }) => {
        const rectangleIndex = i.mul(SHADOW_LEVEL_COUNT).add(level);
        const rectangle = this.rectangles.element(rectangleIndex).toVar();
        const isPastStart = record.x
          .greaterThanEqual(rectangle.x)
          .and(record.y.greaterThanEqual(rectangle.y));
        const isBeforeEnd = record.x
          .lessThanEqual(rectangle.z)
          .and(record.y.lessThanEqual(rectangle.w));
        If(isPastStart.and(isBeforeEnd), () => {
          isInvalid.assign(true);
          Break();
        });
      });
      If(isInvalid, () => {
        slot.w.assign(uint(0));
      });
    });
  });
}
