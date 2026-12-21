import type { Box3 } from "three";
import {
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
  type StorageBufferNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  atomicAdd,
  atomicLoad,
  atomicStore,
  Break,
  countOneBits,
  float,
  Fn,
  If,
  instanceIndex,
  localId,
  Loop,
  storage,
  uint,
  uniform,
  uvec4,
  workgroupId,
} from "three/tsl";
import type {
  ShadowCasterChanges,
  ShadowLayerKind,
} from "../casters/ShadowCasters";
import {
  DEPTH_SCALE,
  SHADOW_CONTACT_RANGE,
  SHADOW_LEVEL_COUNT,
  SHADOW_LOCAL_RANGE,
  SHADOW_PAGE_COUNT,
  SHADOW_PAGES_PER_LEVEL,
  SHADOW_POOL_CAPACITY,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";
import {
  EMPTY_PAGE_RANGE,
  getPageKey,
  getWindowCenter,
  getWindowPage,
  growPageRanges,
  isPageInWindow,
  shadowClipmap,
  type ShadowView,
} from "./ShadowClipmap";
import { PAGE_WORD_COUNT, type ShadowPageRequests } from "./ShadowPageRequests";

export const PAGE_TEXEL_COUNT = SHADOW_STORED_PAGE_TEXELS ** 2;
export const FLAG_START = SHADOW_POOL_CAPACITY * PAGE_TEXEL_COUNT;
export const CUTOFF_START = FLAG_START + SHADOW_POOL_CAPACITY;
const DYNAMIC_KEY_FLAG = 0x80000000;
const PAGE_KEY_MASK = DYNAMIC_KEY_FLAG - 1;
const TABLE_SHIFT = { static: 0, dynamic: 16 };
const CLEAR_WORKGROUP_SIZE = 256;
const CLEAR_WORKGROUPS = 128;
const MAX_INVALIDATION_BOXES = 512;
const RECTANGLE_COUNT = MAX_INVALIDATION_BOXES * SHADOW_LEVEL_COUNT;
const NEEDED = 0;
const MISSES = 1;
const BASE = 2;
const LEVEL_MISSES = 3;
const LEVEL_CURSORS = LEVEL_MISSES + SHADOW_LEVEL_COUNT;
const LAYER_LANES = LEVEL_CURSORS + SHADOW_LEVEL_COUNT;
const EMPTY = LAYER_LANES;
const REUSABLE = LAYER_LANES + 1;
const FIRST_LANE = { static: 0, dynamic: LAYER_LANES + 2 };
const RESET_LANE_COUNT = { static: LAYER_LANES + 2, dynamic: LAYER_LANES };
const COUNTER_COUNT = 2 * LAYER_LANES + 2;

export class ShadowPageCache {
  readonly uFrame = uniform(0, "uint");
  readonly depth;
  readonly readDepth;
  // low 16 bits -> static slot
  // high 16 bits -> dynamic slot
  readonly table;
  readonly readTable;
  // xy -> page coordinate, z -> page key, w -> generation
  readonly records;
  readonly readRecords;
  readonly lastNeededFrame;
  // front -> empty slots
  // back -> cached slots
  readonly freeSlots;
  // static lanes
  // empty and cached slot counts
  // dynamic lanes
  readonly counters;
  readonly staticAllocation;
  readonly dynamicAllocation;
  private readonly invalidationNode;
  // per box and level: xy -> first page, zw -> last page
  private readonly ranges = new Uint32Array(RECTANGLE_COUNT * 4);
  private readonly rangeAttribute = new StorageBufferAttribute(this.ranges, 4);
  private readonly rectangles;
  private readonly uRangeCount = uniform(0, "uint");

  constructor(readonly requests: ShadowPageRequests) {
    const depthAttribute = createDepthAttribute();
    const tableAttribute = createAttribute(SHADOW_PAGE_COUNT, 1, "table");
    const recordAttribute = createRecordAttribute();
    const { count } = depthAttribute;
    this.depth = storage(depthAttribute, "uint", count).toAtomic();
    this.readDepth = createReadView(depthAttribute, "uint");
    this.table = storage(tableAttribute, "uint", SHADOW_PAGE_COUNT);
    this.readTable = createReadView(tableAttribute, "uint");
    this.records = storage(recordAttribute, "uvec4", SHADOW_POOL_CAPACITY);
    this.readRecords = createReadView(recordAttribute, "uvec4");
    this.lastNeededFrame = createStorage(SHADOW_POOL_CAPACITY, "frames");
    this.freeSlots = createStorage(SHADOW_POOL_CAPACITY, "free slots");
    this.counters = createStorage(COUNTER_COUNT, "counters").toAtomic();
    this.rangeAttribute.name = "Shadow invalidation";
    this.rectangles = createReadView(this.rangeAttribute, "uvec4");
    this.staticAllocation = new ShadowPageAllocation(
      "static",
      this,
      requests.bits,
    );
    this.dynamicAllocation = new ShadowPageAllocation(
      "dynamic",
      this,
      requests.dynamicBits,
    );
    this.invalidationNode = this.invalidateBoxes()
      .compute(SHADOW_POOL_CAPACITY)
      .setName("Shadow static invalidation");
  }

  get freeCount() {
    const empty = atomicLoad(this.counters.element(EMPTY));
    return empty.add(atomicLoad(this.counters.element(REUSABLE)));
  }

  collectInvalidations(nodes: ComputeNode[], boxes: readonly Box3[]) {
    nodes.push(this.invalidationNode);
    const count = Math.min(boxes.length, MAX_INVALIDATION_BOXES);
    this.uRangeCount.value = count;
    if (count === 0) return;
    for (let range = 0; range < count * SHADOW_LEVEL_COUNT; range++)
      this.ranges.set(EMPTY_PAGE_RANGE, range * 4);
    for (let index = 0; index < boxes.length; index++) {
      const offset = Math.min(index, count - 1) * SHADOW_LEVEL_COUNT * 4;
      growPageRanges(this.ranges, offset, boxes[index]);
    }
    this.rangeAttribute.needsUpdate = true;
  }

  async readStats(renderer: WebGPURenderer) {
    const buffer = await renderer.getArrayBufferAsync(this.counters.value);
    const values = new Uint32Array(buffer);
    const staticNeeded = values[FIRST_LANE.static + NEEDED];
    const dynamicNeeded = values[FIRST_LANE.dynamic + NEEDED];
    return { needed: staticNeeded + dynamicNeeded, dynamic: dynamicNeeded };
  }

  // 0 -> missing, which reads as the reserved lit page
  lookupPage = Fn<
    [coordinate: Node<"uvec2">, level: Node<"uint">],
    Node<"uint">
  >(([coordinate, level]) => {
    const key = getPageKey(level, coordinate).toVar();
    const entry = this.readTable.element(key).toVar();
    const staticSlot = entry.bitAnd(0xffff);
    const dynamicSlot = entry.shiftRight(16);
    const { staticAllocation, dynamicAllocation } = this;
    const cached = staticAllocation.findSlot(staticSlot, key, coordinate);
    const moving = dynamicAllocation
      .findSlot(dynamicSlot, key, coordinate)
      .toVar();
    return moving.greaterThan(0).select(moving, cached);
  });

  hasCasters = Fn<[slot: Node<"uint">], Node<"bool">>(([slot]) => {
    const flagIndex = slot.add(FLAG_START);
    return this.readDepth.element(flagIndex).notEqual(0);
  });

  private loadDepth = Fn<
    [slot: Node<"uint">, texel: Node<"uvec2">],
    Node<"float">
  >(([slot, texel]) => {
    const index = getDepthIndex(slot, texel);
    return float(this.readDepth.element(index)).div(DEPTH_SCALE);
  });

  isTexelLit = Fn<
    [slot: Node<"uint">, texel: Node<"uvec2">, distance: Node<"float">],
    Node<"float">
  >(([slot, texel, distance]) => {
    const depth = getNormalizedDepth(distance);
    return float(depth.lessThanEqual(this.loadDepth(slot, texel)));
  });

  getBlockerGap = Fn<
    [slot: Node<"uint">, texel: Node<"uvec2">, distance: Node<"float">],
    Node<"float">
  >(([slot, texel, distance]) => {
    const { uMinimumLightDistance, uMaximumLightDistance } = shadowClipmap;
    const range = uMaximumLightDistance.sub(uMinimumLightDistance);
    const depth = this.loadDepth(slot, texel).toVar();
    const gap = distance.sub(uMinimumLightDistance).sub(depth.mul(range));
    return depth.lessThan(1).select(gap, float(0));
  });

  private invalidateBoxes = Fn(() => {
    const slot = this.records.element(instanceIndex);
    const record = slot.toVar();
    const isStatic = record.z.bitAnd(uint(DYNAMIC_KEY_FLAG)).equal(0);
    const isCached = record.w.equal(this.staticAllocation.uGeneration);
    If(isStatic.and(isCached), () => {
      const level = record.z.div(SHADOW_PAGES_PER_LEVEL).toVar();
      const center = getWindowCenter(level);
      const requested = atomicLoad(
        this.requests.cutoffs.element(record.z),
      ).toVar();
      const cached = this.readDepth.element(instanceIndex.add(CUTOFF_START));
      const { uMaximumLightDistance, uMinimumLightDistance } = shadowClipmap;
      const range = uMaximumLightDistance.sub(uMinimumLightDistance);
      const shift = float(requested)
        .sub(float(cached))
        .abs()
        .mul(range)
        .div(DEPTH_SCALE);
      const hasMoved = requested
        .notEqual(uint(0xffffffff))
        .and(shift.greaterThan(SHADOW_LOCAL_RANGE - SHADOW_CONTACT_RANGE));
      const isInvalid = isPageInWindow(record.xy, center)
        .not()
        .or(hasMoved)
        .toVar();
      Loop({ start: 0, end: this.uRangeCount, type: "uint" }, ({ i }) => {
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

export class ShadowPageAllocation {
  readonly uGeneration = uniform(1, "uint");
  readonly jobs;
  private readonly firstLane;
  private readonly keyFlag;
  // contains cache misses during classification, then only allocated jobs
  private readonly jobBits;
  private readonly nodes;

  constructor(
    readonly kind: ShadowLayerKind,
    readonly cache: ShadowPageCache,
    private readonly neededBits: StorageBufferNode<"uint">,
  ) {
    this.firstLane = FIRST_LANE[kind];
    this.keyFlag = kind === "dynamic" ? DYNAMIC_KEY_FLAG : 0;
    this.jobBits = createStorage(PAGE_WORD_COUNT, `${kind} job bits`);
    this.jobs = createStorage(SHADOW_POOL_CAPACITY, `${kind} jobs`);
    this.nodes = this.createNodes();
  }

  get jobCount() {
    const { cache, firstLane } = this;
    const missLane = cache.counters.element(firstLane + MISSES);
    const baseLane = cache.counters.element(firstLane + BASE);
    // an atomic read used twice must be held, or three emits it as a dropped statement
    const misses = atomicLoad(missLane).toVar();
    const base = atomicLoad(baseLane).toVar();
    const available = cache.freeCount.sub(base).toVar();
    return misses.lessThan(available).select(misses, available);
  }

  collect(
    nodes: ComputeNode[],
    view: ShadowView,
    changes: ShadowCasterChanges,
  ) {
    const { kind, cache } = this;
    const isStatic = kind === "static";
    if (!isStatic || view.hasLightSpaceChanged) this.uGeneration.value++;
    if (isStatic) {
      cache.uFrame.value++;
      cache.collectInvalidations(nodes, changes.invalidations);
    }
    nodes.push(...this.nodes);
  }

  findSlot = Fn<
    [slot: Node<"uint">, key: Node<"uint">, coordinate: Node<"uvec2">],
    Node<"uint">
  >(([slot, key, coordinate]) => {
    const record = this.cache.readRecords.element(slot).toVar();
    const isResident = record.x
      .equal(coordinate.x)
      .and(record.y.equal(coordinate.y))
      .and(record.z.equal(key.bitOr(uint(this.keyFlag))))
      .and(record.w.equal(this.uGeneration));
    return isResident.select(slot, uint(0));
  });

  getJobWord = Fn<[key: Node<"uint">], Node<"uint">>(([key]) =>
    this.jobBits.element(key.div(32)),
  );

  // only call for a set bit in the allocated job mask
  getJobSlot = Fn<[key: Node<"uint">], Node<"uint">>(([key]) =>
    this.cache.readTable
      .element(key)
      .shiftRight(TABLE_SHIFT[this.kind])
      .bitAnd(0xffff),
  );

  private createNodes() {
    const { kind } = this;
    const resetLaneCount = RESET_LANE_COUNT[kind];
    const nodes = [
      this.resetCounter()
        .compute(resetLaneCount, [resetLaneCount])
        .setName(`Shadow ${kind} reset`),
      this.classifyPages()
        .compute(PAGE_WORD_COUNT)
        .setName(`Shadow ${kind} classify`),
    ];
    if (kind === "static")
      nodes.push(
        this.collectFreeSlots()
          .compute(SHADOW_POOL_CAPACITY)
          .setName("Shadow free slots"),
      );
    const clearCount = CLEAR_WORKGROUPS * CLEAR_WORKGROUP_SIZE;
    nodes.push(
      this.orderLevels().compute(1, [1]).setName(`Shadow ${kind} order`),
      this.allocatePages()
        .compute(PAGE_WORD_COUNT)
        .setName(`Shadow ${kind} allocate`),
      this.clearPages()
        .compute(clearCount, [CLEAR_WORKGROUP_SIZE])
        .setName(`Shadow ${kind} clear`),
    );
    return nodes;
  }

  private resetCounter = Fn(() => {
    const lane = instanceIndex.add(this.firstLane);
    atomicStore(this.cache.counters.element(lane), 0);
  });

  private classifyPages = Fn(() => {
    const { cache, firstLane, kind } = this;
    const word = atomicLoad(this.neededBits.element(instanceIndex)).toVar();
    const misses = uint(0).toVar();
    If(word.notEqual(0), () => {
      atomicAdd(cache.counters.element(firstLane + NEEDED), countOneBits(word));
      const firstKey = instanceIndex.mul(32).toVar();
      const level = firstKey.div(SHADOW_PAGES_PER_LEVEL).toVar();
      if (kind === "dynamic") misses.assign(word);
      else {
        const center = getWindowCenter(level).toVar();
        Loop({ start: 0, end: 32, type: "uint" }, ({ i }) => {
          const bit = uint(1).shiftLeft(i).toVar();
          If(word.bitAnd(bit).notEqual(0), () => {
            const key = firstKey.add(i).toVar();
            const coordinate = getWindowPage(key, center).toVar();
            const slot = cache.readTable.element(key).bitAnd(0xffff);
            const resident = this.findSlot(slot, key, coordinate).toVar();
            If(resident.greaterThan(0), () => {
              cache.lastNeededFrame.element(resident).assign(cache.uFrame);
            }).Else(() => {
              misses.assign(misses.bitOr(bit));
            });
          });
        });
      }
      const levelLane = level.add(firstLane + LEVEL_MISSES);
      atomicAdd(cache.counters.element(levelLane), countOneBits(misses));
    });
    this.jobBits.element(instanceIndex).assign(misses);
  });

  private collectFreeSlots = Fn(() => {
    const { cache } = this;
    const isNeeded = cache.lastNeededFrame
      .element(instanceIndex)
      .equal(cache.uFrame);
    // slot 0 stays the reserved lit page
    If(instanceIndex.greaterThan(0).and(isNeeded.not()), () => {
      const record = cache.readRecords.element(instanceIndex).toVar();
      const isStatic = record.z.bitAnd(uint(DYNAMIC_KEY_FLAG)).equal(0);
      const isCached = isStatic.and(record.w.equal(this.uGeneration));
      const lane = isCached.select(uint(REUSABLE), uint(EMPTY));
      const index = atomicAdd(cache.counters.element(lane), 1).toVar();
      const backIndex = uint(SHADOW_POOL_CAPACITY - 1).sub(index);
      const freeIndex = isCached.select(backIndex, index);
      cache.freeSlots.element(freeIndex).assign(instanceIndex);
    });
  });

  // coarse levels take the first slots, so a full pool drops fine pages
  private orderLevels = Fn(() => {
    const { cache, firstLane, kind } = this;
    const { counters } = cache;
    const cursor = uint(0).toVar();
    if (kind === "dynamic") {
      const staticLane = FIRST_LANE.static + MISSES;
      const staticMisses = atomicLoad(counters.element(staticLane)).toVar();
      const freeCount = cache.freeCount.toVar();
      const isFull = staticMisses.greaterThan(freeCount);
      cursor.assign(isFull.select(freeCount, staticMisses));
    }
    const base = cursor.toVar();
    atomicStore(counters.element(firstLane + BASE), cursor);
    Loop(
      { start: SHADOW_LEVEL_COUNT - 1, end: 0, condition: ">=", type: "int" },
      ({ i: level }) => {
        const cursorLane = level.add(firstLane + LEVEL_CURSORS);
        const missesLane = level.add(firstLane + LEVEL_MISSES);
        atomicStore(counters.element(cursorLane), cursor);
        cursor.addAssign(atomicLoad(counters.element(missesLane)));
      },
    );
    atomicStore(counters.element(firstLane + MISSES), cursor.sub(base));
  });

  private allocatePages = Fn(() => {
    const { cache, firstLane } = this;
    const { counters } = cache;
    const word = this.jobBits.element(instanceIndex).toVar();
    If(word.notEqual(0), () => {
      const firstKey = instanceIndex.mul(32).toVar();
      const level = firstKey.div(SHADOW_PAGES_PER_LEVEL).toVar();
      const center = getWindowCenter(level).toVar();
      const cursorLane = level.add(firstLane + LEVEL_CURSORS);
      const counter = counters.element(cursorLane);
      const index = atomicAdd(counter, countOneBits(word)).toVar();
      const base = atomicLoad(counters.element(firstLane + BASE)).toVar();
      const emptyCount = atomicLoad(counters.element(EMPTY)).toVar();
      const freeCount = cache.freeCount.toVar();
      const allocated = uint(0).toVar();
      Loop({ start: 0, end: 32, type: "uint" }, ({ i }) => {
        If(word.shiftRight(i).bitAnd(1).notEqual(0), () => {
          If(index.lessThan(freeCount), () => {
            const isEmpty = index.lessThan(emptyCount);
            const backIndex = uint(SHADOW_POOL_CAPACITY - 1)
              .add(emptyCount)
              .sub(index);
            const freeIndex = isEmpty.select(index, backIndex);
            const slot = cache.freeSlots.element(freeIndex).toVar();
            const key = firstKey.add(i).toVar();
            const coordinate = getWindowPage(key, center);
            const flaggedKey = key.bitOr(uint(this.keyFlag));
            const record = uvec4(coordinate, flaggedKey, this.uGeneration);
            cache.records.element(slot).assign(record);
            this.writeTableSlot(key, slot);
            this.jobs.element(index.sub(base)).assign(slot);
            allocated.assign(allocated.bitOr(uint(1).shiftLeft(i)));
          });
          index.addAssign(1);
        });
      });
      this.jobBits.element(instanceIndex).assign(allocated);
    });
  });

  private writeTableSlot = Fn<[key: Node<"uint">, slot: Node<"uint">], void>(
    ([key, slot]) => {
      const shift = TABLE_SHIFT[this.kind];
      const entry = this.cache.table.element(key);
      const keepMask = uint(0xffff).shiftLeft(16 - shift);
      const slotBits = slot.shiftLeft(shift);
      entry.assign(entry.bitAnd(keepMask).bitOr(slotBits));
    },
    "void",
  );

  private clearPages = Fn(() => {
    const { cache, kind } = this;
    const { depth } = cache;
    Loop(
      {
        start: workgroupId.x,
        end: this.jobCount,
        type: "uint",
        update: CLEAR_WORKGROUPS,
      },
      ({ i: job }) => {
        const slot = this.jobs.element(job).toVar();
        const pageStart = slot.mul(PAGE_TEXEL_COUNT).toVar();
        let source: Node<"uint"> | undefined;
        if (kind === "dynamic") {
          // seed the scratch page so the cached page stays intact
          const record = cache.readRecords.element(slot).toVar();
          const key = record.z.bitAnd(uint(PAGE_KEY_MASK)).toVar();
          const staticSlot = cache.readTable.element(key).bitAnd(0xffff);
          const { staticAllocation } = cache;
          source = staticAllocation
            .findSlot(staticSlot, key, record.xy)
            .toVar();
        }
        const sourceStart = source?.mul(PAGE_TEXEL_COUNT).toVar();
        If(localId.x.equal(0), () => {
          const flag = source
            ? atomicLoad(depth.element(source.add(FLAG_START)))
            : uint(0);
          atomicStore(depth.element(slot.add(FLAG_START)), flag);
          const cutoff = source
            ? atomicLoad(depth.element(source.add(CUTOFF_START)))
            : atomicLoad(
                cache.requests.cutoffs.element(
                  cache.readRecords.element(slot).z,
                ),
              );
          atomicStore(depth.element(slot.add(CUTOFF_START)), cutoff);
        });
        Loop(
          {
            start: localId.x,
            end: uint(PAGE_TEXEL_COUNT),
            type: "uint",
            update: CLEAR_WORKGROUP_SIZE,
          },
          ({ i: texel }) => {
            const initialDepth = sourceStart
              ? atomicLoad(depth.element(sourceStart.add(texel)))
              : uint(DEPTH_SCALE);
            atomicStore(depth.element(pageStart.add(texel)), initialDepth);
          },
        );
      },
    );
  });
}

const getDepthIndex = Fn<
  [slot: Node<"uint">, texel: Node<"uvec2">],
  Node<"uint">
>(([slot, texel]) => {
  const row = texel.y.mul(SHADOW_STORED_PAGE_TEXELS);
  return slot.mul(PAGE_TEXEL_COUNT).add(row).add(texel.x);
});

const getNormalizedDepth = Fn<[distance: Node<"float">], Node<"float">>(
  ([distance]) => {
    const { uMinimumLightDistance, uMaximumLightDistance } = shadowClipmap;
    const range = uMaximumLightDistance.sub(uMinimumLightDistance);
    return distance.sub(uMinimumLightDistance).div(range).min(1);
  },
);

export const createReadView = <T extends "uint" | "uvec4" | "vec4">(
  attribute: StorageBufferAttribute,
  type: T,
) => storage(attribute, type, attribute.count).toReadOnly();

export const getRecordLevel = Fn<[record: Node<"uvec4">], Node<"uint">>(
  ([record]) =>
    record.z.bitAnd(uint(PAGE_KEY_MASK)).div(SHADOW_PAGES_PER_LEVEL),
);

const createAttribute = (count: number, itemSize: number, name: string) => {
  const attribute = new StorageBufferAttribute(
    new Uint32Array(count * itemSize),
    itemSize,
  );
  attribute.name = `Shadow ${name}`;
  return attribute;
};

const createStorage = (count: number, name: string) =>
  storage(createAttribute(count, 1, name), "uint", count);

const createDepthAttribute = () => {
  const attribute = createAttribute(
    CUTOFF_START + SHADOW_POOL_CAPACITY,
    1,
    "depth",
  );
  attribute.array.fill(DEPTH_SCALE, 0, PAGE_TEXEL_COUNT);
  return attribute;
};

const createRecordAttribute = () => {
  const attribute = createAttribute(SHADOW_POOL_CAPACITY, 4, "records");
  attribute.array.fill(0xffffffff, 0, 3);
  return attribute;
};
