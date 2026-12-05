import {
  StorageBufferAttribute,
  type Node,
  type StorageBufferNode,
} from "three/webgpu";
import {
  atomicAdd,
  atomicLoad,
  atomicStore,
  Break,
  Fn,
  If,
  instanceIndex,
  Loop,
  storage,
  uint,
  uniform,
  uvec4,
} from "three/tsl";
import {
  VSM_LEVEL_COUNT,
  VSM_PAGES_PER_LEVEL,
  VSM_POOL_CAPACITY,
} from "../vsmConfig";
import {
  createPageRanks,
  getPageLevelRequests,
  getPageTotal,
  getPageWordRank,
  PAGE_WORD_COUNT,
} from "./requestPages";
import {
  EMPTY_PAGE_RANGE,
  getWindowCenter,
  getWindowPage,
  growPageRanges,
  isPageInWindow,
} from "./VSMClipmap";
import type { Box3 } from "three";
import type { VSMPageStorage } from "./VSMPages";

const MAX_INVALIDATION_BOXES = 512;
const FREE_SLOT_OFFSET = VSM_POOL_CAPACITY;
const COUNTER_ALLOCATED = 0;
const COUNTER_ACTIVE = 1;
const COUNTER_EMPTY = 2;
const COUNTER_NEEDED = 3;
const COUNTER_REUSABLE = 4;
const COUNTER_COUNT = 5;

const resetStaticCounters = Fn<
  [counters: StorageBufferNode<"uint">, ranks: StorageBufferNode<"uint">],
  void
>(([counters, ranks]) => {
  atomicStore(counters.element(COUNTER_ALLOCATED), 0);
  atomicStore(counters.element(COUNTER_ACTIVE), 0);
  atomicStore(counters.element(COUNTER_EMPTY), 0);
  atomicStore(counters.element(COUNTER_NEEDED), getPageTotal(ranks));
  atomicStore(counters.element(COUNTER_REUSABLE), 0);
});

const invalidateSlots = Fn<
  [
    pages: VSMPageStorage,
    rectangles: StorageBufferNode<"uvec4">,
    rectangleCount: Node<"uint">,
  ],
  void
>(([pages, rectangles, rectangleCount]) => {
  const { clipmap, slotPages } = pages;
  const slot = slotPages.element(instanceIndex);
  const old = slot.toVar();
  If(old.w.equal(clipmap.pageGeneration), () => {
    const level = old.z.div(VSM_PAGES_PER_LEVEL).toVar();
    const center = getWindowCenter(
      clipmap.cameraPosition,
      clipmap.lightBasis,
      level,
    );
    const isInvalid = isPageInWindow(old.xy, center).not().toVar();
    Loop({ start: 0, end: rectangleCount, type: "uint" }, ({ i }) => {
      const rectangle = rectangles
        .element(i.mul(VSM_LEVEL_COUNT).add(level))
        .toVar();
      const pastStart = old.x
        .greaterThanEqual(rectangle.x)
        .and(old.y.greaterThanEqual(rectangle.y));
      const beforeEnd = old.x
        .lessThanEqual(rectangle.z)
        .and(old.y.lessThanEqual(rectangle.w));
      If(pastStart.and(beforeEnd), () => {
        isInvalid.assign(true);
        Break();
      });
    });
    If(isInvalid, () => {
      slot.assign(uvec4(old.xyz, 0));
    });
  });
});

const classifyRequests = Fn<
  [
    pages: VSMPageStorage,
    bits: StorageBufferNode<"uint">,
    ranks: StorageBufferNode<"uint">,
    misses: StorageBufferNode<"uint">,
    counters: StorageBufferNode<"uint">,
  ],
  void
>(([pages, bits, ranks, misses, counters]) => {
  const { clipmap, slotState, activeFrame } = pages;
  const word = atomicLoad(bits.element(instanceIndex)).toVar();
  const result = uint(0).toVar();
  If(word.notEqual(0), () => {
    const rank = getPageWordRank(bits, ranks, instanceIndex).toVar();
    const firstKey = instanceIndex.mul(32).toVar();
    const level = firstKey.div(VSM_PAGES_PER_LEVEL).toVar();
    const center = getWindowCenter(
      clipmap.cameraPosition,
      clipmap.lightBasis,
      level,
    ).toVar();
    Loop({ start: 0, end: 32, type: "uint" }, ({ i }) => {
      If(rank.greaterThanEqual(VSM_POOL_CAPACITY), () => {
        Break();
      });
      const bit = uint(1).shiftLeft(i).toVar();
      If(word.bitAnd(bit).notEqual(0), () => {
        const key = firstKey.add(i).toVar();
        const coordinate = getWindowPage(key, center).toVar();
        const [slot, isResident] = pages.findStaticPage(key, coordinate);
        If(isResident, () => {
          slotState.element(slot).assign(uvec4(activeFrame, 0, 0, 0));
          atomicAdd(counters.element(COUNTER_ACTIVE), 1);
        }).Else(() => {
          result.assign(result.bitOr(bit));
        });
        rank.addAssign(1);
      });
    });
  });
  misses.element(instanceIndex).assign(result);
});

const collectFreeSlots = Fn<
  [
    pages: VSMPageStorage,
    counters: StorageBufferNode<"uint">,
    slots: StorageBufferNode<"uint">,
  ],
  void
>(([pages, counters, slots]) => {
  const { clipmap, slotPages, slotState, activeFrame } = pages;
  If(slotState.element(instanceIndex).x.notEqual(activeFrame), () => {
    const isEmpty = slotPages
      .element(instanceIndex)
      .w.notEqual(clipmap.pageGeneration);
    If(isEmpty, () => {
      const index = atomicAdd(counters.element(COUNTER_EMPTY), 1).toVar();
      slots.element(index).assign(instanceIndex);
    }).Else(() => {
      // the empty and reusable lists grow inward from opposite ends.
      const index = atomicAdd(counters.element(COUNTER_REUSABLE), 1).toVar();
      slots
        .element(uint(FREE_SLOT_OFFSET - 1).sub(index))
        .assign(instanceIndex);
    });
  });
});

const fillMissing = Fn<
  [
    pages: VSMPageStorage,
    counters: StorageBufferNode<"uint">,
    misses: StorageBufferNode<"uint">,
    slots: StorageBufferNode<"uint">,
  ],
  void
>(([pages, counters, misses, slots]) => {
  const { clipmap, pageSlots, slotPages, slotState, activeFrame, writeJob } =
    pages;
  const word = misses.element(instanceIndex).toVar();
  If(word.notEqual(0), () => {
    const emptyCount = atomicLoad(counters.element(COUNTER_EMPTY)).toVar();
    const firstKey = instanceIndex.mul(32).toVar();
    const level = firstKey.div(VSM_PAGES_PER_LEVEL).toVar();
    const center = getWindowCenter(
      clipmap.cameraPosition,
      clipmap.lightBasis,
      level,
    ).toVar();
    Loop({ start: 0, end: 32, type: "uint" }, ({ i }) => {
      If(word.shiftRight(i).bitAnd(1).notEqual(0), () => {
        const allocation = atomicAdd(
          counters.element(COUNTER_ALLOCATED),
          1,
        ).toVar();
        const isEmpty = allocation.lessThan(emptyCount);
        const reusableIndex = uint(FREE_SLOT_OFFSET - 1).sub(
          allocation.sub(emptyCount),
        );
        const slot = slots
          .element(isEmpty.select(allocation, reusableIndex))
          .toVar();
        const key = firstKey.add(i).toVar();
        const coordinate = getWindowPage(key, center).toVar();
        slotPages
          .element(slot)
          .assign(uvec4(coordinate, key, clipmap.pageGeneration));
        slotState
          .element(slot)
          .assign(uvec4(activeFrame, 0, 0, allocation.add(1)));
        pageSlots.element(key).assign(slot.add(1));
        writeJob(allocation, { pageTableIndex: key, slot, coordinate });
        atomicAdd(counters.element(COUNTER_ACTIVE), 1);
      });
    });
  });
});

export class VSMStaticPageJobs {
  readonly counters = new StorageBufferAttribute(
    new Uint32Array(COUNTER_COUNT),
    1,
  );
  private ranks;
  private misses = new StorageBufferAttribute(
    new Uint32Array(PAGE_WORD_COUNT),
    1,
  );
  private freeSlots = new StorageBufferAttribute(
    new Uint32Array(VSM_POOL_CAPACITY),
    1,
  );
  private invalidationValues = new Uint32Array(
    MAX_INVALIDATION_BOXES * VSM_LEVEL_COUNT * 4,
  );
  private invalidationRects = new StorageBufferAttribute(
    this.invalidationValues,
    4,
  );
  private invalidationCount = uniform(0, "uint");
  readonly nodes;
  readonly allocatedCount;

  constructor(
    private readonly pages: VSMPageStorage,
    bits: StorageBufferNode<"uint">,
  ) {
    this.counters.name = "VSM static page counters";
    this.misses.name = "VSM static page misses";
    this.freeSlots.name = "VSM free page slots";
    this.invalidationRects.name = "VSM page invalidation";
    this.ranks = createPageRanks(bits, "VSM static page ranks");
    const counters = storage(this.counters, "uint", COUNTER_COUNT).toAtomic();
    const readCounters = storage(
      this.counters,
      "uint",
      COUNTER_COUNT,
    ).toReadOnly();
    const misses = storage(this.misses, "uint", PAGE_WORD_COUNT);
    const freeSlots = storage(this.freeSlots, "uint", VSM_POOL_CAPACITY);
    const rectangles = storage(
      this.invalidationRects,
      "uvec4",
      MAX_INVALIDATION_BOXES * VSM_LEVEL_COUNT,
    );
    this.allocatedCount = readCounters.element(COUNTER_ALLOCATED);
    this.nodes = [
      ...this.ranks.nodes,
      resetStaticCounters(counters, this.ranks.rows)
        .compute(1)
        .setName("VSM static page reset"),
      invalidateSlots(pages, rectangles, this.invalidationCount)
        .compute(VSM_POOL_CAPACITY)
        .setName("VSM invalidate static pages"),
      classifyRequests(pages, bits, this.ranks.rows, misses, counters)
        .compute(PAGE_WORD_COUNT)
        .setName("VSM classify static pages"),
      collectFreeSlots(pages, counters, freeSlots)
        .compute(VSM_POOL_CAPACITY)
        .setName("VSM free static slots"),
      fillMissing(pages, counters, misses, freeSlots)
        .compute(PAGE_WORD_COUNT)
        .setName("VSM allocate static pages"),
    ];
  }

  updateInvalidation(boxes: readonly Box3[]) {
    const { x, y } = this.pages.clipmap.lightBasis;
    const count = Math.min(boxes.length, MAX_INVALIDATION_BOXES);
    this.invalidationCount.value = count;
    if (count === 0) return;
    for (let record = 0; record < count * VSM_LEVEL_COUNT; record++) {
      this.invalidationValues.set(EMPTY_PAGE_RANGE, record * 4);
    }
    for (let index = 0; index < boxes.length; index++) {
      const offset = Math.min(index, count - 1) * VSM_LEVEL_COUNT * 4;
      growPageRanges(
        this.invalidationValues,
        offset,
        boxes[index],
        x.value,
        y.value,
      );
    }
    this.invalidationRects.needsUpdate = true;
  }

  async readStats(
    read: (attribute: StorageBufferAttribute) => Promise<ArrayBuffer>,
  ) {
    const [counterBuffer, rankBuffer] = await Promise.all([
      read(this.counters),
      read(this.ranks.attribute),
    ]);
    const values = new Uint32Array(counterBuffer);
    const ranks = new Uint32Array(rankBuffer);
    const byLevel = [];
    let remaining = VSM_POOL_CAPACITY;
    for (let clipmapIndex = 0; clipmapIndex < VSM_LEVEL_COUNT; clipmapIndex++) {
      const requested = getPageLevelRequests(ranks, clipmapIndex);
      const admitted = Math.min(requested, remaining);
      byLevel.push({ requested, admitted, dropped: requested - admitted });
      remaining -= admitted;
    }
    return {
      needed: values[COUNTER_NEEDED],
      active: values[COUNTER_ACTIVE],
      allocated: values[COUNTER_ALLOCATED],
      byLevel,
    };
  }

  dispose() {
    for (const node of this.nodes) node.dispose();
    this.ranks.attribute.dispose();
    this.counters.dispose();
    this.misses.dispose();
    this.freeSlots.dispose();
    this.invalidationRects.dispose();
  }
}
