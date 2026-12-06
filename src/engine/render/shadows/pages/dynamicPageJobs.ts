import { StorageBufferAttribute, type Node } from "three/webgpu";
import {
  atomicLoad,
  Break,
  Fn,
  If,
  instanceIndex,
  Loop,
  storage,
  uint,
  uvec2,
} from "three/tsl";
import {
  SHADOW_DYNAMIC_CAPACITY,
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGES_PER_LEVEL,
  SHADOW_POOL_CAPACITY,
} from "../shadowConfig";
import {
  countOneBits,
  createPageBits,
  resetPageBits,
  setPageBit,
} from "./pageRequests";
import type { ShadowPageStorage } from "./ShadowPages";

const WORDS_PER_LEVEL = SHADOW_POOL_CAPACITY / 32;
const TOUCH_WORD_COUNT = SHADOW_LEVEL_COUNT * WORDS_PER_LEVEL;

export class ShadowDynamicPageJobs {
  private readonly bits = createPageBits(
    "Shadow dynamic page touches",
    TOUCH_WORD_COUNT,
  );
  private readonly ranksAttribute = new StorageBufferAttribute(
    new Uint32Array(TOUCH_WORD_COUNT + 1),
    1,
  );
  private readonly ranks = storage(
    this.ranksAttribute,
    "uint",
    TOUCH_WORD_COUNT + 1,
  );
  readonly resetNode;
  readonly nodes;
  readonly requestedCount = this.ranks.element(TOUCH_WORD_COUNT);
  readonly allocatedCount = this.requestedCount
    .lessThan(SHADOW_DYNAMIC_CAPACITY)
    .select(this.requestedCount, uint(SHADOW_DYNAMIC_CAPACITY));

  constructor(private readonly pages: ShadowPageStorage) {
    this.ranksAttribute.name = "Shadow dynamic page ranks";
    this.resetNode = resetPageBits(this.bits.node)
      .compute(TOUCH_WORD_COUNT)
      .setName("Shadow reset dynamic touches");
    this.nodes = [
      this.rankTouchedSlots().compute(1).setName("Shadow rank dynamic pages"),
      this.assignPages()
        .compute(TOUCH_WORD_COUNT)
        .setName("Shadow allocate dynamic pages"),
    ];
  }

  markPage = Fn<[key: Node<"uint">, coordinate: Node<"uvec2">], void>(
    ([key, coordinate]) => {
      const { slotState, activeFrame } = this.pages;
      const [slot, isResident] = this.pages.findStaticPage(key, coordinate);
      const isActive = slotState.element(slot).x.equal(activeFrame);
      If(isResident.and(isActive), () => {
        const clipmapIndex = key.div(SHADOW_PAGES_PER_LEVEL);
        setPageBit(
          this.bits.node,
          clipmapIndex.mul(SHADOW_POOL_CAPACITY).add(slot),
        );
      });
    },
    "void",
  );

  async readStats(
    read: (attribute: StorageBufferAttribute) => Promise<ArrayBuffer>,
  ) {
    const ranks = new Uint32Array(await read(this.ranksAttribute));
    const requested = ranks[TOUCH_WORD_COUNT];
    const byLevel = [];
    for (
      let clipmapIndex = 0;
      clipmapIndex < SHADOW_LEVEL_COUNT;
      clipmapIndex++
    ) {
      const start = ranks[clipmapIndex * WORDS_PER_LEVEL];
      const end = ranks[(clipmapIndex + 1) * WORDS_PER_LEVEL];
      const admitted =
        Math.min(end, SHADOW_DYNAMIC_CAPACITY) -
        Math.min(start, SHADOW_DYNAMIC_CAPACITY);
      byLevel.push({
        requested: end - start,
        admitted,
        dropped: end - start - admitted,
      });
    }
    return {
      requested,
      allocated: Math.min(requested, SHADOW_DYNAMIC_CAPACITY),
      byLevel,
    };
  }

  dispose() {
    this.resetNode.dispose();
    for (const node of this.nodes) node.dispose();
    this.bits.attribute.dispose();
    this.ranksAttribute.dispose();
  }

  private rankTouchedSlots = Fn(() => {
    const count = uint(0).toVar();
    Loop(
      { start: 0, end: TOUCH_WORD_COUNT, type: "uint" },
      ({ i: wordIndex }) => {
        this.ranks.element(wordIndex).assign(count);
        count.addAssign(
          countOneBits(atomicLoad(this.bits.node.element(wordIndex))),
        );
      },
    );
    this.ranks.element(TOUCH_WORD_COUNT).assign(count);
  });

  private assignPages = Fn(() => {
    const { clipmap, slotPages, slotState, writeJob, dynamicOffset } =
      this.pages;
    const marks = atomicLoad(this.bits.node.element(instanceIndex)).toVar();
    If(marks.notEqual(0), () => {
      const dynamicSlot = this.ranks.element(instanceIndex).toVar();
      const firstStaticSlot = instanceIndex
        .mod(WORDS_PER_LEVEL)
        .mul(32)
        .toVar();
      Loop({ start: 0, end: 32, type: "uint" }, ({ i: bitIndex }) => {
        If(dynamicSlot.greaterThanEqual(SHADOW_DYNAMIC_CAPACITY), () => {
          Break();
        });
        If(marks.shiftRight(bitIndex).bitAnd(1).notEqual(0), () => {
          const staticSlot = firstStaticSlot.add(bitIndex).toVar();
          const page = slotPages.element(staticSlot).toVar();
          slotState
            .element(staticSlot)
            .yz.assign(uvec2(clipmap.frame, dynamicSlot.add(1)));
          writeJob(dynamicSlot.add(dynamicOffset), {
            pageTableIndex: page.z,
            slot: dynamicSlot,
            coordinate: page.xy,
          });
          dynamicSlot.addAssign(1);
        });
      });
    });
  });
}
