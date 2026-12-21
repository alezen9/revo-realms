import type { Box3 } from "three";
import {
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
  type StorageBufferNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  all,
  atomicAdd,
  atomicLoad,
  atomicStore,
  Break,
  countOneBits,
  countTrailingZeros,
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
  vec2,
  vec3,
  workgroupId,
} from "three/tsl";
import {
  SHADOW_LAST_LEVEL,
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_COUNT,
  SHADOW_PAGE_WORD_COUNT,
  SHADOW_PAGES_PER_WORD,
  SHADOW_POOL_CAPACITY,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";
import {
  getPageKey,
  getPageMeters,
  getPageOrigin,
  getTexelMeters,
  getWindowPage,
  isPageInWindow,
  LIGHT_SPACE_DEPTH_METERS,
  shadowClipmap,
} from "./ShadowClipmap";
import type { ShadowPageRequests } from "./ShadowPageRequests";

// the page's own slice, then the next one toward the sun
export const SLICES_PER_PAGE = 2;
const PAGE_VALUE_COUNT = SHADOW_STORED_PAGE_TEXELS ** 2 * SLICES_PER_PAGE;
export const DEPTH_STEPS_PER_METER = 4096;
const WORDS_PER_LEVEL = SHADOW_PAGE_WORD_COUNT / SHADOW_LEVEL_COUNT;
const FREE_LEVEL = SHADOW_LEVEL_COUNT;
const SEED_WORKGROUP_SIZE = 256;
const SEED_WORKGROUPS = 128;
const MAX_CHANGED_BOXES = 512;

const RESIDENT_COUNT = 0;
const EMPTY_COUNT = 1;
const REUSABLE_COUNT = 2;
const FIRST_JOB = 3;
const JOB_END = 4;
const COUNTER_COUNT = 5;

export class ShadowPageCache {
  // per texel and slice: distance along the sun ray of the caster nearest the sun
  readonly depth;
  // per page: slot to read, 0 -> no casters
  readonly table;
  // xyz -> page coordinate, w -> level
  readonly readRecords;
  // pages visible surfaces read this frame
  readonly neededPages = createStorage(SHADOW_PAGE_WORD_COUNT, "needed");
  // the ones among them without a finished static page
  readonly missingPages = createStorage(SHADOW_PAGE_WORD_COUNT, "missing");
  // pages a layer has casters for, then the ones that got a slot
  readonly drawnPages = createStorage(
    SHADOW_PAGE_WORD_COUNT,
    "drawn",
  ).toAtomic();
  private readonly readDepth;
  private readonly readTable;
  private readonly records;
  // the static page a moving page replaces for one frame, 0 -> none
  private readonly coveredSlots = createStorage(
    SHADOW_POOL_CAPACITY,
    "covered slots",
  );
  private readonly lastNeededFrame = createStorage(
    SHADOW_POOL_CAPACITY,
    "last needed frame",
  );
  // front -> empty slots, back -> slots with a finished page nobody reads
  // a job draws into the free slot with its own index
  private readonly freeSlots = createStorage(
    SHADOW_POOL_CAPACITY,
    "free slots",
  );
  private readonly counters = createStorage(
    COUNTER_COUNT,
    "counters",
  ).toAtomic();
  // two per box: light space min, then max
  private readonly changedBoxes = new StorageBufferAttribute(
    new Float32Array(MAX_CHANGED_BOXES * 2 * 4),
    4,
  );
  private readonly readChangedBoxes = createReadView(this.changedBoxes, "vec4");
  private readonly uChangedBoxCount = uniform(0, "uint");
  private readonly uHasLightSpaceChanged = uniform(0, "uint");
  private readonly uFrame = uniform(0, "uint");
  private readonly frameNodes: ComputeNode[];
  private readonly layerNode;
  private readonly allocationNodes: ComputeNode[] = [];

  constructor(private readonly requests: ShadowPageRequests) {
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

    this.frameNodes = [
      this.removeMovingPages()
        .compute(SHADOW_POOL_CAPACITY)
        .setName("Shadow remove moving pages"),
      this.removeStalePages()
        .compute(SHADOW_POOL_CAPACITY)
        .setName("Shadow remove stale pages"),
      this.resetCounters()
        .compute(COUNTER_COUNT, [COUNTER_COUNT])
        .setName("Shadow counters"),
      this.findMissingPages()
        .compute(SHADOW_PAGE_WORD_COUNT)
        .setName("Shadow missing pages"),
      this.collectFreeSlots()
        .compute(SHADOW_POOL_CAPACITY)
        .setName("Shadow free slots"),
    ];
    this.layerNode = this.beginLayer()
      .compute(SHADOW_PAGE_WORD_COUNT)
      .setName("Shadow layer start");
    // coarse levels take slots first, so a full pool drops the finest pages
    for (let level = SHADOW_LAST_LEVEL; level >= 0; level--)
      this.allocationNodes.push(
        this.allocateLevel(uint(level))
          .compute(WORDS_PER_LEVEL)
          .setName("Shadow allocate"),
      );
    this.allocationNodes.push(
      this.seedPages()
        .compute(SEED_WORKGROUPS * SEED_WORKGROUP_SIZE, [SEED_WORKGROUP_SIZE])
        .setName("Shadow seed pages"),
    );
  }

  collectFrame(
    nodes: ComputeNode[],
    hasLightSpaceChanged: boolean,
    changedBounds: readonly Box3[],
  ) {
    this.uFrame.value++;
    this.uHasLightSpaceChanged.value = Number(hasLightSpaceChanged);
    this.writeChangedBoxes(changedBounds);
    nodes.push(...this.frameNodes);
  }

  collectLayerStart(nodes: ComputeNode[]) {
    nodes.push(this.layerNode);
  }

  collectAllocation(nodes: ComputeNode[]) {
    nodes.push(...this.allocationNodes);
  }

  async readStats(renderer: WebGPURenderer) {
    const buffer = await renderer.getArrayBufferAsync(this.counters.value);
    const values = new Uint32Array(buffer);
    // the moving layer draws last, so the job range is its own
    const dynamic = values[JOB_END] - values[FIRST_JOB];
    return { needed: values[RESIDENT_COUNT] + values[JOB_END], dynamic };
  }

  getSlot = Fn<[key: Node<"uint">], Node<"uint">>(([key]) =>
    this.readTable.element(key),
  );

  // x -> caster in the page's own slice
  // y -> caster in the next slice toward the sun
  loadCasters = Fn<[depthIndex: Node<"uint">], Node<"vec2">>(([depthIndex]) => {
    const own = this.readDepth.element(depthIndex);
    const next = this.readDepth.element(depthIndex.add(1));
    return vec2(float(own), float(next)).div(DEPTH_STEPS_PER_METER);
  });

  private get freeCount() {
    const empty = atomicLoad(this.counters.element(EMPTY_COUNT));
    return empty.add(atomicLoad(this.counters.element(REUSABLE_COUNT)));
  }

  // jobs past the free slots never got a page
  private get drawnJobEnd() {
    // an atomic read used twice must be held, or three emits it as a dropped statement
    const jobEnd = atomicLoad(this.counters.element(JOB_END)).toVar();
    const freeCount = this.freeCount.toVar();
    return jobEnd.lessThan(freeCount).select(jobEnd, freeCount);
  }

  private getFreeSlot = Fn<[job: Node<"uint">], Node<"uint">>(([job]) => {
    const emptyCount = atomicLoad(this.counters.element(EMPTY_COUNT)).toVar();
    const reusableIndex = uint(SHADOW_POOL_CAPACITY - 1)
      .add(emptyCount)
      .sub(job);
    const isEmpty = job.lessThan(emptyCount);
    return this.freeSlots.element(isEmpty.select(job, reusableIndex));
  });

  private writeChangedBoxes(bounds: readonly Box3[]) {
    const { array } = this.changedBoxes;
    const count = Math.min(bounds.length, MAX_CHANGED_BOXES);
    this.uChangedBoxCount.value = count;
    if (!count) return;
    // boxes past the last one grow it
    const boxes = bounds.slice(0, count).map((box) => box.clone());
    for (const box of bounds.slice(count)) boxes[count - 1].union(box);
    for (let index = 0; index < count; index++) {
      const box = boxes[index].applyMatrix4(shadowClipmap.uLightMatrix.value);
      box.min.toArray(array, index * 8);
      box.max.toArray(array, index * 8 + 4);
    }
    this.changedBoxes.needsUpdate = true;
  }

  // last frame's moving pages hand their place back to the static page
  private removeMovingPages = Fn(() => {
    const job = instanceIndex;
    const firstJob = atomicLoad(this.counters.element(FIRST_JOB));
    const jobEnd = this.drawnJobEnd.toVar();
    If(job.greaterThanEqual(firstJob).and(job.lessThan(jobEnd)), () => {
      const slot = this.getFreeSlot(job).toVar();
      const record = this.records.element(slot);
      const key = getPageKey(record.xyz, record.w);
      this.table.element(key).assign(this.coveredSlots.element(slot));
      record.w.assign(uint(FREE_LEVEL));
    });
  });

  private removeStalePages = Fn(() => {
    const record = this.records.element(instanceIndex);
    const page = record.toVar();
    If(page.w.notEqual(FREE_LEVEL), () => {
      const isStale = isPageInWindow(page.xyz, page.w)
        .not()
        .or(this.uHasLightSpaceChanged.equal(1))
        .toVar();
      // a page also stores the slice before its own
      const meters = getPageMeters(page.w).toVar();
      const apron = getTexelMeters(page.w).mul(SHADOW_PAGE_APRON);
      const corner = getPageOrigin(page.xyz).mul(meters).toVar();
      const minimum = corner.sub(vec3(apron, apron, meters.z)).toVar();
      const maximum = corner
        .add(meters)
        .add(vec3(apron, apron, 0))
        .toVar();
      Loop({ start: 0, end: this.uChangedBoxCount, type: "uint" }, ({ i }) => {
        const boxMinimum = this.readChangedBoxes.element(i.mul(2)).xyz;
        const boxMaximum = this.readChangedBoxes.element(i.mul(2).add(1)).xyz;
        const isBeforeEnd = all(boxMinimum.lessThanEqual(maximum));
        const isPastStart = all(boxMaximum.greaterThanEqual(minimum));
        isStale.assign(isStale.or(isBeforeEnd.and(isPastStart)));
      });
      If(isStale, () => {
        this.table.element(getPageKey(page.xyz, page.w)).assign(0);
        record.w.assign(uint(FREE_LEVEL));
      });
    });
  });

  private resetCounters = Fn(() => {
    atomicStore(this.counters.element(instanceIndex), 0);
  });

  private findMissingPages = Fn(() => {
    const requested = this.requests.bits.element(instanceIndex);
    const needed = atomicLoad(requested).toVar();
    const missing = uint(0).toVar();
    If(needed.notEqual(0), () => {
      atomicStore(requested, 0);
      const pages = needed.toVar();
      Loop(() => {
        If(pages.equal(0), () => {
          Break();
        });
        const page = uint(0).toVar();
        page.assign(countTrailingZeros(pages));
        const key = instanceIndex.mul(SHADOW_PAGES_PER_WORD).add(page);
        const slot = this.readTable.element(key).toVar();
        If(slot.greaterThan(0), () => {
          this.lastNeededFrame.element(slot).assign(this.uFrame);
        }).Else(() => {
          missing.assign(missing.bitOr(uint(1).shiftLeft(page)));
        });
        pages.assign(pages.bitAnd(pages.sub(1)));
      });
      const residentCount = countOneBits(needed.bitXor(missing));
      atomicAdd(this.counters.element(RESIDENT_COUNT), residentCount);
    });
    this.neededPages.element(instanceIndex).assign(needed);
    this.missingPages.element(instanceIndex).assign(missing);
  });

  private collectFreeSlots = Fn(() => {
    const slot = instanceIndex;
    const isNeeded = this.lastNeededFrame.element(slot).equal(this.uFrame);
    // slot 0 stays the page without casters
    If(slot.greaterThan(0).and(isNeeded.not()), () => {
      const isEmpty = this.readRecords
        .element(slot)
        .w.equal(FREE_LEVEL)
        .toVar();
      const lane = isEmpty.select(uint(EMPTY_COUNT), uint(REUSABLE_COUNT));
      const index = atomicAdd(this.counters.element(lane), 1).toVar();
      const backIndex = uint(SHADOW_POOL_CAPACITY - 1).sub(index);
      const freeIndex = isEmpty.select(index, backIndex);
      this.freeSlots.element(freeIndex).assign(slot);
    });
  });

  private beginLayer = Fn(() => {
    atomicStore(this.drawnPages.element(instanceIndex), 0);
    If(instanceIndex.equal(0), () => {
      const jobEnd = atomicLoad(this.counters.element(JOB_END)).toVar();
      atomicStore(this.counters.element(FIRST_JOB), jobEnd);
    });
  });

  private allocateLevel = Fn<[level: Node<"uint">], void>(([level]) => {
    const wordIndex = level.mul(WORDS_PER_LEVEL).add(instanceIndex).toVar();
    const word = this.drawnPages.element(wordIndex);
    const pages = atomicLoad(word).toVar();
    If(pages.notEqual(0), () => {
      const jobCounter = this.counters.element(JOB_END);
      const job = atomicAdd(jobCounter, countOneBits(pages)).toVar();
      const freeCount = this.freeCount.toVar();
      const allocated = uint(0).toVar();
      Loop(() => {
        If(pages.equal(0).or(job.greaterThanEqual(freeCount)), () => {
          Break();
        });
        const page = uint(0).toVar();
        page.assign(countTrailingZeros(pages));
        const key = wordIndex.mul(SHADOW_PAGES_PER_WORD).add(page).toVar();
        const slot = this.getFreeSlot(job).toVar();
        this.placePage(slot, key);
        allocated.assign(allocated.bitOr(uint(1).shiftLeft(page)));
        pages.assign(pages.bitAnd(pages.sub(1)));
        job.addAssign(1);
      });
      atomicStore(word, allocated);
    });
  });

  private placePage = Fn<[slot: Node<"uint">, key: Node<"uint">], void>(
    ([slot, key]) => {
      const record = this.records.element(slot);
      const oldPage = record.toVar();
      If(oldPage.w.notEqual(FREE_LEVEL), () => {
        this.table.element(getPageKey(oldPage.xyz, oldPage.w)).assign(0);
      });
      const entry = this.table.element(key);
      const level = key.div(SHADOW_PAGE_COUNT / SHADOW_LEVEL_COUNT);
      this.coveredSlots.element(slot).assign(entry);
      entry.assign(slot);
      record.assign(uvec4(getWindowPage(key), level));
    },
    "void",
  );

  // a new page starts as a copy of the page it covers, slot 0 is the empty one
  private seedPages = Fn(() => {
    const firstJob = atomicLoad(this.counters.element(FIRST_JOB)).toVar();
    const jobEnd = this.drawnJobEnd.toVar();
    Loop(
      {
        start: firstJob.add(workgroupId.x),
        end: jobEnd,
        type: "uint",
        update: SEED_WORKGROUPS,
      },
      ({ i: job }) => {
        const slot = this.getFreeSlot(job).toVar();
        const covered = this.coveredSlots.element(slot);
        const target = slot.mul(PAGE_VALUE_COUNT).toVar();
        const source = covered.mul(PAGE_VALUE_COUNT).toVar();
        Loop(
          {
            start: localId.x,
            end: uint(PAGE_VALUE_COUNT),
            type: "uint",
            update: SEED_WORKGROUP_SIZE,
          },
          ({ i: value }) => {
            const seed = atomicLoad(this.depth.element(source.add(value)));
            atomicStore(this.depth.element(target.add(value)), seed);
          },
        );
      },
    );
  });
}

// texel counts from the apron
export const getDepthIndex = Fn<
  [slot: Node<"uint">, texel: Node<"uvec2">],
  Node<"uint">
>(([slot, texel]) => {
  const row = texel.y.mul(SHADOW_STORED_PAGE_TEXELS);
  const texelIndex = row.add(texel.x).mul(SLICES_PER_PAGE);
  return slot.mul(PAGE_VALUE_COUNT).add(texelIndex);
});

export const createReadView = <T extends "uint" | "uvec4" | "vec4">(
  attribute: StorageBufferAttribute,
  type: T,
) => storage(attribute, type, attribute.count).toReadOnly();

export const createStorage = (
  count: number,
  name: string,
): StorageBufferNode<"uint"> =>
  storage(createAttribute(count, 1, name), "uint", count);

const createAttribute = (count: number, itemSize: number, name: string) => {
  const attribute = new StorageBufferAttribute(
    new Uint32Array(count * itemSize),
    itemSize,
  );
  attribute.name = `Shadow ${name}`;
  return attribute;
};

const createDepthAttribute = () => {
  const count = SHADOW_POOL_CAPACITY * PAGE_VALUE_COUNT;
  const attribute = createAttribute(count, 1, "depth");
  // no caster reads as one behind every surface
  const emptyDepth = LIGHT_SPACE_DEPTH_METERS * DEPTH_STEPS_PER_METER;
  attribute.array.fill(emptyDepth, 0, PAGE_VALUE_COUNT);
  return attribute;
};

const createRecordAttribute = () => {
  const attribute = createAttribute(SHADOW_POOL_CAPACITY, 4, "records");
  attribute.array.fill(FREE_LEVEL);
  return attribute;
};
