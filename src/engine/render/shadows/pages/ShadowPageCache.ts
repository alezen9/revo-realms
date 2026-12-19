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
import { ClusterCulling } from "../raster/ClusterCulling";
import {
  DEPTH_SCALE,
  SHADOW_DYNAMIC_CAPACITY,
  SHADOW_PAGE_TEXELS,
  SHADOW_PAGES_PER_LEVEL,
  SHADOW_POOL_CAPACITY,
} from "../shadowConfig";
import type { ShadowLayerKind } from "../casters/ShadowCasters";
import {
  createReadView,
  createDepthPool,
  FLAG_START,
  PAGE_TEXEL_COUNT,
} from "./ShadowPagePool";
import { PAGE_WORD_COUNT } from "./pageRequests";
import { getWindowCenter, getWindowPage } from "./ShadowClipmap";

const CLEAR_WORKGROUP_SIZE = 256;
const CLEAR_WORKGROUPS = 128;
const ALLOCATED = 0;
const EMPTY = 1;
const REUSABLE = 2;
const NEEDED = 3;
const LAYER_CAPACITY = {
  static: SHADOW_POOL_CAPACITY,
  dynamic: SHADOW_DYNAMIC_CAPACITY,
};
const TABLE_SHIFT = { static: 0, dynamic: 16 };

export class ShadowPageCache {
  readonly capacity;
  readonly uGeneration = uniform(1, "uint");
  readonly slotOffset;
  readonly uIsReady = uniform(0);
  private readonly uFrame = uniform(0, "uint");
  private readonly tableShift;
  private readonly attributes: StorageBufferAttribute[] = [];
  readonly table;
  readonly readTable;
  // xy -> page coordinate, z -> page key, w -> generation
  readonly records;
  readonly readRecords;
  private readonly lastNeededFrame;
  private readonly counters;
  private readonly freeSlots;
  private readonly misses;
  readonly jobs;
  readonly culling: ClusterCulling;
  private readonly coreNodes;

  constructor(
    readonly kind: ShadowLayerKind,
    readonly pool: ReturnType<typeof createDepthPool>,
    tableAttribute: StorageBufferAttribute,
    private readonly neededBits: StorageBufferNode<"uint">,
  ) {
    const capacity = LAYER_CAPACITY[kind];
    this.slotOffset = kind === "dynamic" ? SHADOW_POOL_CAPACITY : 0;
    const records = this.createBuffer(capacity, 4, "records");
    this.capacity = capacity;
    this.tableShift = TABLE_SHIFT[kind];
    this.table = storage(tableAttribute, "uint", tableAttribute.count);
    this.readTable = createReadView(tableAttribute, "uint");
    this.records = storage(records, "uvec4", capacity);
    this.readRecords = createReadView(records, "uvec4");
    this.lastNeededFrame = this.createStorage(capacity, "last needed frame");
    this.counters = this.createStorage(4, "counters").toAtomic();
    this.freeSlots = this.createStorage(capacity, "free slots");
    this.misses = this.createStorage(PAGE_WORD_COUNT, "misses");
    this.jobs = this.createStorage(capacity, "jobs");
    this.culling = new ClusterCulling(this);
    this.coreNodes = this.createCoreNodes();
  }

  get jobCount() {
    const allocated = atomicLoad(this.counters.element(ALLOCATED)).toVar();
    const empty = atomicLoad(this.counters.element(EMPTY));
    const reusable = atomicLoad(this.counters.element(REUSABLE));
    const free = empty.add(reusable).toVar();
    return allocated.lessThan(free).select(allocated, free);
  }

  invalidateAll() {
    this.uGeneration.value++;
  }

  collect(nodes: ComputeNode[]) {
    this.uFrame.value++;
    this.uIsReady.value = 1;
    nodes.push(...this.coreNodes);
  }

  async readCounterValues(renderer: WebGPURenderer) {
    const buffer = await renderer.getArrayBufferAsync(this.counters.value);
    const values = new Uint32Array(buffer);
    const free = values[EMPTY] + values[REUSABLE];
    const drawn = Math.min(values[ALLOCATED], free);
    return {
      needed: values[NEEDED],
      drawn,
    };
  }

  findSlot = Fn<
    [entry: Node<"uint">, key: Node<"uint">, coordinate: Node<"uvec2">],
    Node<"uint">
  >(([entry, key, coordinate]) => {
    const slotPlusOne = entry
      .shiftRight(this.tableShift)
      .bitAnd(0xffff)
      .toVar();
    const slot = getSlotIndex(slotPlusOne);
    const record = this.readRecords.element(slot).toVar();
    const isResident = slotPlusOne
      .greaterThan(0)
      .and(record.x.equal(coordinate.x))
      .and(record.y.equal(coordinate.y))
      .and(record.z.equal(key))
      .and(record.w.equal(this.uGeneration));
    return isResident.select(slotPlusOne, uint(0));
  });

  loadDepth = Fn<[slot: Node<"uint">, texel: Node<"uvec2">], Node<"float">>(
    ([slot, texel]) => {
      const texelIndex = texel.y.mul(SHADOW_PAGE_TEXELS).add(texel.x);
      const depthIndex = slot.mul(PAGE_TEXEL_COUNT).add(texelIndex);
      return float(this.pool.readDepth.element(depthIndex)).div(DEPTH_SCALE);
    },
  );

  hasCasters = Fn<[slot: Node<"uint">], Node<"bool">>(([slot]) => {
    const flagIndex = slot.add(FLAG_START);
    return this.pool.readDepth.element(flagIndex).notEqual(0);
  });

  isTexelLit = Fn<
    [slot: Node<"uint">, texel: Node<"uvec2">, distance: Node<"float">],
    Node<"float">
  >(([slot, texel, distance]) => {
    const range = this.pool.uMaximumDistance.sub(this.pool.uMinimumDistance);
    const depth = distance.sub(this.pool.uMinimumDistance).div(range).min(1);
    return float(depth.lessThanEqual(this.loadDepth(slot, texel)));
  });

  getBlockerGap = Fn<
    [
      slot: Node<"uint">,
      texel: Node<"uvec2">,
      distance: Node<"float">,
      minimumGap: Node<"float">,
    ],
    Node<"float">
  >(([slot, texel, distance, minimumGap]) => {
    const depth = this.loadDepth(slot, texel).toVar();
    const range = this.pool.uMaximumDistance.sub(this.pool.uMinimumDistance);
    const blockerDistance = depth.mul(range).add(this.pool.uMinimumDistance);
    const gap = distance.sub(blockerDistance);
    const isBlocked = depth.lessThan(1).and(gap.greaterThan(minimumGap));
    return isBlocked.select(gap, float(0));
  });

  private createBuffer(count: number, itemSize: number, name: string) {
    const array = new Uint32Array(count * itemSize);
    const attribute = new StorageBufferAttribute(array, itemSize);
    attribute.name = `Shadow ${this.kind} ${name}`;
    this.attributes.push(attribute);
    return attribute;
  }

  private createStorage(count: number, name: string) {
    return storage(this.createBuffer(count, 1, name), "uint", count);
  }

  private createCoreNodes() {
    const { kind, capacity } = this;
    const clearCount = CLEAR_WORKGROUPS * CLEAR_WORKGROUP_SIZE;
    return [
      this.resetCounters().compute(1, [1]).setName(`Shadow ${kind} reset`),
      this.classifyPages()
        .compute(PAGE_WORD_COUNT)
        .setName(`Shadow ${kind} classify`),
      this.collectFreeSlots()
        .compute(capacity)
        .setName(`Shadow ${kind} free slots`),
      this.allocatePages()
        .compute(PAGE_WORD_COUNT)
        .setName(`Shadow ${kind} allocate`),
      this.clearPages()
        .compute(clearCount, [CLEAR_WORKGROUP_SIZE])
        .setName(`Shadow ${kind} clear`),
    ];
  }

  private resetCounters = Fn(() => {
    atomicStore(this.counters.element(ALLOCATED), 0);
    atomicStore(this.counters.element(EMPTY), 0);
    atomicStore(this.counters.element(REUSABLE), 0);
    atomicStore(this.counters.element(NEEDED), 0);
  });

  private classifyPages = Fn(() => {
    const word = atomicLoad(this.neededBits.element(instanceIndex)).toVar();
    const result = uint(0).toVar();
    If(word.notEqual(0), () => {
      atomicAdd(this.counters.element(NEEDED), countOneBits(word));
      const firstKey = instanceIndex.mul(32).toVar();
      const level = firstKey.div(SHADOW_PAGES_PER_LEVEL);
      const center = getWindowCenter(level).toVar();
      Loop({ start: 0, end: 32, type: "uint" }, ({ i }) => {
        const bit = uint(1).shiftLeft(i).toVar();
        If(word.bitAnd(bit).notEqual(0), () => {
          const key = firstKey.add(i).toVar();
          const coordinate = getWindowPage(key, center).toVar();
          const entry = this.readTable.element(key);
          const slotPlusOne = this.findSlot(entry, key, coordinate).toVar();
          If(slotPlusOne.greaterThan(0), () => {
            this.lastNeededFrame
              .element(slotPlusOne.sub(1))
              .assign(this.uFrame);
          }).Else(() => {
            result.assign(result.bitOr(bit));
          });
        });
      });
    });
    this.misses.element(instanceIndex).assign(result);
  });

  private collectFreeSlots = Fn(() => {
    const isNeeded = this.lastNeededFrame
      .element(instanceIndex)
      .equal(this.uFrame);
    If(isNeeded.not(), () => {
      const record = this.readRecords.element(instanceIndex);
      const generation = record.w;
      if (this.kind === "dynamic") {
        // only last frame's owners can clear the upper half before reallocation
        If(generation.equal(this.uGeneration.sub(1)), () => {
          const entry = this.table.element(record.z);
          entry.assign(entry.bitAnd(0xffff));
        });
      }
      If(generation.notEqual(this.uGeneration), () => {
        const index = atomicAdd(this.counters.element(EMPTY), 1);
        this.freeSlots.element(index).assign(instanceIndex);
      }).Else(() => {
        const index = atomicAdd(this.counters.element(REUSABLE), 1);
        const backIndex = uint(this.capacity - 1).sub(index);
        this.freeSlots.element(backIndex).assign(instanceIndex);
      });
    });
  });

  private allocatePages = Fn(() => {
    const word = this.misses.element(instanceIndex).toVar();
    If(word.notEqual(0), () => {
      const emptyCount = atomicLoad(this.counters.element(EMPTY)).toVar();
      const reusableCount = atomicLoad(this.counters.element(REUSABLE));
      const freeCount = emptyCount.add(reusableCount).toVar();
      const firstKey = instanceIndex.mul(32).toVar();
      const level = firstKey.div(SHADOW_PAGES_PER_LEVEL);
      const center = getWindowCenter(level).toVar();
      Loop({ start: 0, end: 32, type: "uint" }, ({ i }) => {
        If(word.shiftRight(i).bitAnd(1).notEqual(0), () => {
          const allocation = atomicAdd(this.counters.element(ALLOCATED), 1);
          const index = allocation.toVar();
          If(index.lessThan(freeCount), () => {
            const isEmpty = index.lessThan(emptyCount);
            const reusableIndex = uint(this.capacity - 1)
              .add(emptyCount)
              .sub(index);
            const freeIndex = isEmpty.select(index, reusableIndex);
            const slot = this.freeSlots.element(freeIndex).toVar();
            const key = firstKey.add(i).toVar();
            const coordinate = getWindowPage(key, center);
            const record = uvec4(coordinate, key, this.uGeneration);
            this.records.element(slot).assign(record);
            this.lastNeededFrame.element(slot).assign(this.uFrame);
            this.writeTableSlot(key, slot);
            this.jobs.element(index).assign(slot);
          });
        });
      });
    });
  });

  private writeTableSlot = Fn<[key: Node<"uint">, slot: Node<"uint">], void>(
    ([key, slot]) => {
      const entry = this.table.element(key);
      const keepMask = uint(0xffff).shiftLeft(16 - this.tableShift);
      const slotBits = slot.add(1).shiftLeft(this.tableShift);
      entry.assign(entry.bitAnd(keepMask).bitOr(slotBits));
    },
    "void",
  );

  private clearPages = Fn(() => {
    const { depth } = this.pool;
    Loop(
      {
        start: workgroupId.x,
        end: this.jobCount,
        type: "uint",
        update: CLEAR_WORKGROUPS,
      },
      ({ i: job }) => {
        const localSlot = this.jobs.element(job).toVar();
        const slot = localSlot.add(this.slotOffset).toVar();
        const pageStart = slot.mul(PAGE_TEXEL_COUNT).toVar();
        let source: Node<"uint"> | undefined;
        if (this.kind === "dynamic") {
          // seed the scratch page before atomicMin so the cached page stays intact
          const key = this.readRecords.element(localSlot).z;
          const entry = this.readTable.element(key);
          source = getSlotIndex(entry.bitAnd(0xffff)).toVar();
        }
        const sourceStart = source?.mul(PAGE_TEXEL_COUNT).toVar();
        If(localId.x.equal(0), () => {
          const flag = source
            ? atomicLoad(depth.element(source.add(FLAG_START)))
            : uint(0);
          atomicStore(depth.element(slot.add(FLAG_START)), flag);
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

export const getSlotIndex = Fn<[slotPlusOne: Node<"uint">], Node<"uint">>(
  ([slotPlusOne]) => {
    const hasSlot = slotPlusOne.greaterThan(0);
    return hasSlot.select(slotPlusOne.sub(1), uint(0));
  },
);
