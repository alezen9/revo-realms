import {
  StorageBufferAttribute,
  type Node,
  type StorageBufferNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  atomicAdd,
  atomicAnd,
  atomicLoad,
  atomicMin,
  atomicOr,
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
  Return,
  storage,
  uint,
  uvec2,
  uvec4,
  vec2,
  workgroupId,
} from "three/tsl";
import {
  SHADOW_COLUMN_COUNT,
  SHADOW_COLUMNS_PER_LEVEL,
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_POOL_CAPACITY,
  SHADOW_SLICE_COUNT,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";
import {
  getColumn,
  getPageKey,
  getWindowPage,
  isPageInWindow,
  shadowClipmap,
} from "./ShadowClipmap";
import type { ShadowPageRequests } from "./ShadowPageRequests";

const TEXELS_PER_PAGE = SHADOW_STORED_PAGE_TEXELS ** 2;
// after its texels a page keeps where the caster nearest the sun is for each tile
const TILES_ACROSS = 8;
const TILE_TEXELS = SHADOW_PAGE_TEXELS / TILES_ACROSS;
// a surface also reads the texels around its own
const TILE_REACH = SHADOW_PAGE_APRON + 1;
const VALUES_PER_PAGE = TEXELS_PER_PAGE + TILES_ACROSS ** 2;
export const POINTS_PER_TEXEL = 16;
const ALL_POINTS = 2 ** POINTS_PER_TEXEL - 1;
const LAST_DISTANCE_STEP = 2 ** (32 - POINTS_PER_TEXEL) - 1;
const EMPTY_TEXEL = LAST_DISTANCE_STEP * 2 ** POINTS_PER_TEXEL;
const FREE_LEVEL = SHADOW_LEVEL_COUNT;
const CLEAR_WORKGROUP_SIZE = 256;
const CLEAR_WORKGROUPS = 128;

const EMPTY_COUNT = 0;
const REUSABLE_COUNT = 1;
const NEEDED_COUNT = 2;
const NEW_COUNT = 3;
// per level, counts become cursors after reserving slots
const RESIDENT_START = 4;
const NEW_START = RESIDENT_START + SHADOW_LEVEL_COUNT;
const COUNTER_COUNT = NEW_START + SHADOW_LEVEL_COUNT;

export class ShadowPageCache {
  // low 16 bits -> points of the texel its casters cover
  // high 16 bits -> where the one nearest the sun is, 0 -> the end toward the sun
  private readonly texels;
  // per page: slot to read, 0 -> no casters
  private readonly table;
  // xyz -> page coordinate
  // w -> level
  readonly readRecords;
  // the pages of a column that hold casters, one bit per slice
  private readonly casterPages = createStorage(
    SHADOW_COLUMN_COUNT,
    "casters",
  ).toAtomic();
  // pages a caster that moved touches, before or after
  readonly changedPages = createStorage(
    SHADOW_COLUMN_COUNT,
    "changed",
  ).toAtomic();
  // pages surfaces read this frame that nothing was drawn into yet
  private readonly missingPages = createStorage(SHADOW_COLUMN_COUNT, "missing");
  // the ones among them with casters, then the ones that got a slot
  readonly drawnPages = createStorage(SHADOW_COLUMN_COUNT, "drawn").toAtomic();
  private readonly readTexels;
  private readonly readTable;
  private readonly records;
  // front -> empty slots
  // back -> cached slots available for reuse
  private readonly freeSlots = createStorage(
    SHADOW_POOL_CAPACITY,
    "free slots",
  );
  private readonly counters = createStorage(
    COUNTER_COUNT,
    "counters",
  ).toAtomic();
  readonly preparationNodes;
  readonly allocationNodes;

  constructor(private readonly requests: ShadowPageRequests) {
    const texelAttribute = createTexelAttribute();
    const tableAttribute = createAttribute(SHADOW_PAGE_COUNT, 1, "table");
    const recordAttribute = createRecordAttribute();
    const { count } = texelAttribute;
    this.texels = storage(texelAttribute, "uint", count).toAtomic();
    this.readTexels = createReadView(texelAttribute, "uint");
    this.table = storage(tableAttribute, "uint", SHADOW_PAGE_COUNT);
    this.readTable = createReadView(tableAttribute, "uint");
    this.records = storage(recordAttribute, "uvec4", SHADOW_POOL_CAPACITY);
    this.readRecords = createReadView(recordAttribute, "uvec4");

    this.preparationNodes = [
      this.removeOutdatedPages()
        .compute(SHADOW_POOL_CAPACITY)
        .setName("Shadow remove outdated pages"),
      this.resetCounters()
        .compute(COUNTER_COUNT, [COUNTER_COUNT])
        .setName("Shadow counters"),
      this.findMissingPages()
        .compute(SHADOW_COLUMN_COUNT)
        .setName("Shadow missing pages"),
    ];
    this.allocationNodes = [
      this.reserveLevels().compute(1, [1]).setName("Shadow reserve levels"),
      this.collectFreeSlots()
        .compute(SHADOW_POOL_CAPACITY)
        .setName("Shadow free slots"),
      this.placePages().compute(SHADOW_COLUMN_COUNT).setName("Shadow allocate"),
      this.clearPages()
        .compute(CLEAR_WORKGROUPS * CLEAR_WORKGROUP_SIZE, [
          CLEAR_WORKGROUP_SIZE,
        ])
        .setName("Shadow clear pages"),
    ];
  }

  async readStats(renderer: WebGPURenderer) {
    const buffer = await renderer.getArrayBufferAsync(this.counters.value);
    const values = new Uint32Array(buffer);
    const free = values[EMPTY_COUNT] + values[REUSABLE_COUNT];
    const drawn = Math.min(values[NEW_COUNT], free);
    return { needed: values[NEEDED_COUNT], drawn };
  }

  getSlot = Fn<[key: Node<"uint">], Node<"uint">>(([key]) =>
    this.readTable.element(key),
  );

  // 0 -> the start of the page's slice, 1 -> its end
  getNearestCaster = Fn<
    [slot: Node<"uint">, positionInPage: Node<"vec2">],
    Node<"float">
  >(([slot, positionInPage]) => {
    const tile = uvec2(positionInPage.mul(TILES_ACROSS));
    const nearest = this.readTexels.element(getTileIndex(slot, tile));
    return getSlicePosition(nearest);
  });

  addCaster = Fn<
    [
      slot: Node<"uint">,
      firstTexel: Node<"uvec2">,
      lastTexel: Node<"uvec2">,
      slicePosition: Node<"float">,
    ],
    void
  >(([slot, firstTexel, lastTexel, slicePosition]) => {
    const steps = uint(slicePosition.mul(LAST_DISTANCE_STEP));
    const nearest = steps.shiftLeft(POINTS_PER_TEXEL).toVar();
    const firstReached = vec2(firstTexel).sub(TILE_REACH).max(0);
    const lastReached = vec2(lastTexel).min(SHADOW_PAGE_TEXELS - 1);
    const firstTile = uvec2(firstReached).div(TILE_TEXELS).toVar();
    const lastTile = uvec2(lastReached).div(TILE_TEXELS);
    const tileGrid = lastTile.sub(firstTile).add(1).toVar();
    const tileCount = tileGrid.x.mul(tileGrid.y);
    Loop({ start: 0, end: tileCount, type: "uint" }, ({ i }) => {
      const offset = uvec2(i.mod(tileGrid.x), i.div(tileGrid.x));
      const index = getTileIndex(slot, firstTile.add(offset));
      atomicMin(this.texels.element(index), nearest);
    });
  }, "void");

  loadTexel = Fn<[index: Node<"uint">], Node<"uint">>(([index]) =>
    this.readTexels.element(index),
  );

  drawTexel = Fn<
    [index: Node<"uint">, slicePosition: Node<"float">, points: Node<"uint">],
    void
  >(([index, slicePosition, points]) => {
    const texel = this.texels.element(index);
    const steps = uint(slicePosition.mul(LAST_DISTANCE_STEP));
    const emptyTexel = steps.shiftLeft(POINTS_PER_TEXEL);
    const replacedTexel = uint(atomicMin(texel, emptyTexel)).toVar();
    // a nearer caster replaces the texel, the points it had still count
    const replacedPoints = replacedTexel.bitAnd(ALL_POINTS);
    atomicOr(texel, replacedPoints.bitOr(points));
  }, "void");

  private getFreeSlotCount = Fn<[], Node<"uint">>(() => {
    const empty = atomicLoad(this.counters.element(EMPTY_COUNT));
    const reusable = atomicLoad(this.counters.element(REUSABLE_COUNT));
    return empty.add(reusable);
  });

  private getFreeSlot = Fn<[job: Node<"uint">], Node<"uint">>(([job]) => {
    const emptyCount = atomicLoad(this.counters.element(EMPTY_COUNT)).toVar();
    const reusableIndex = uint(SHADOW_POOL_CAPACITY - 1)
      .add(emptyCount)
      .sub(job);
    const isEmpty = job.lessThan(emptyCount);
    return this.freeSlots.element(isEmpty.select(job, reusableIndex));
  });

  // outside the window, drawn for an older sun, or touched by a caster that moved
  private removeOutdatedPages = Fn(() => {
    const record = this.records.element(instanceIndex);
    const page = record.toVar();
    If(page.w.equal(FREE_LEVEL), () => {
      Return();
    });

    const column = getColumn(page.xyz, page.w).toVar();
    const turned = shadowClipmap.uTurnedLevels.shiftRight(page.w);
    const slice = page.z.mod(SHADOW_SLICE_COUNT).toVar();
    const changed = atomicLoad(this.changedPages.element(column)).shiftRight(
      slice,
    );
    const isOutdated = turned.bitOr(changed).bitAnd(1).equal(1);
    const isOutside = isPageInWindow(page.xyz, page.w).not();
    If(isOutdated.or(isOutside), () => {
      this.removePage(column, slice);
      record.w.assign(uint(FREE_LEVEL));
    });
  });

  private removePage = Fn<[column: Node<"uint">, slice: Node<"uint">], void>(
    ([column, slice]) => {
      const others = uint(1).shiftLeft(slice.mod(SHADOW_SLICE_COUNT)).bitNot();
      atomicAnd(this.casterPages.element(column), others);
      this.table.element(getPageKey(column, slice)).assign(0);
    },
    "void",
  );

  private resetCounters = Fn(() => {
    atomicStore(this.counters.element(instanceIndex), 0);
  });

  private findMissingPages = Fn(() => {
    const column = instanceIndex;
    const needed = atomicLoad(this.requests.bits.element(column)).toVar();
    const cached = atomicLoad(this.casterPages.element(column));
    const resident = needed.bitAnd(cached).toVar();
    If(resident.notEqual(0), () => {
      const level = column.div(SHADOW_COLUMNS_PER_LEVEL);
      const count = this.counters.element(level.add(RESIDENT_START));
      atomicAdd(count, countOneBits(resident));
    });
    this.missingPages.element(column).assign(needed.bitXor(resident));
    atomicStore(this.changedPages.element(column), 0);
    atomicStore(this.drawnPages.element(column), 0);
  });

  requestDraw = Fn<[column: Node<"uint">, slices: Node<"uint">], void>(
    ([column, slices]) => {
      const pages = this.missingPages.element(column).bitAnd(slices).toVar();
      If(pages.notEqual(0), () => {
        const alreadyRequested = atomicOr(
          this.drawnPages.element(column),
          pages,
        ).toVar();
        const added = pages.bitAnd(alreadyRequested.bitNot());
        const level = column.div(SHADOW_COLUMNS_PER_LEVEL);
        const count = this.counters.element(level.add(NEW_START));
        atomicAdd(count, countOneBits(added));
      });
    },
    "void",
  );

  // coarser levels first, cached pages first within each level
  private reserveLevels = Fn(() => {
    const needed = uint(0).toVar();
    const newPages = uint(0).toVar();
    Loop(
      { start: SHADOW_LEVEL_COUNT - 1, end: 0, condition: ">=", type: "int" },
      ({ i }) => {
        const resident = this.counters.element(i.add(RESIDENT_START));
        const pending = this.counters.element(i.add(NEW_START));
        const residentCount = atomicLoad(resident).toVar();
        const newCount = atomicLoad(pending).toVar();
        atomicStore(resident, needed);
        atomicStore(pending, newPages);
        needed.addAssign(residentCount.add(newCount));
        newPages.addAssign(newCount);
      },
    );
    atomicStore(this.counters.element(NEEDED_COUNT), needed);
    atomicStore(this.counters.element(NEW_COUNT), newPages);
  });

  private collectFreeSlots = Fn(() => {
    const slot = instanceIndex;
    // slot 0 stays the page without casters
    If(slot.equal(0), () => {
      Return();
    });

    const page = this.readRecords.element(slot).toVar();
    const isEmpty = page.w.equal(FREE_LEVEL);
    If(isEmpty, () => {
      const index = atomicAdd(this.counters.element(EMPTY_COUNT), 1).toVar();
      this.freeSlots.element(index).assign(slot);
      Return();
    });

    const column = getColumn(page.xyz, page.w);
    const requests = atomicLoad(this.requests.bits.element(column));
    const slice = page.z.mod(SHADOW_SLICE_COUNT);
    const isRequested = requests.shiftRight(slice).bitAnd(1).notEqual(0);
    If(isRequested, () => {
      const cursor = this.counters.element(page.w.add(RESIDENT_START));
      const rank = atomicAdd(cursor, 1).toVar();
      If(rank.lessThan(SHADOW_POOL_CAPACITY - 1), () => {
        Return();
      });
    });

    const index = atomicAdd(this.counters.element(REUSABLE_COUNT), 1).toVar();
    const backIndex = uint(SHADOW_POOL_CAPACITY - 1).sub(index);
    this.freeSlots.element(backIndex).assign(slot);
  });

  private placePages = Fn(() => {
    const column = instanceIndex;
    atomicStore(this.requests.bits.element(column), 0);
    const pending = this.drawnPages.element(column);
    const pages = atomicLoad(pending).toVar();
    If(pages.equal(0), () => {
      Return();
    });

    const level = column.div(SHADOW_COLUMNS_PER_LEVEL);
    const cursor = this.counters.element(level.add(NEW_START));
    const job = atomicAdd(cursor, countOneBits(pages)).toVar();
    const freeCount = this.getFreeSlotCount().toVar();
    const allocated = uint(0).toVar();
    Loop(() => {
      const isFull = job.greaterThanEqual(freeCount);
      If(pages.equal(0).or(isFull), () => {
        Break();
      });
      const slice = uint(0).toVar();
      slice.assign(countTrailingZeros(pages));
      this.placePage(this.getFreeSlot(job), column, slice);
      allocated.assign(allocated.bitOr(uint(1).shiftLeft(slice)));
      pages.assign(pages.bitAnd(pages.sub(1)));
      job.addAssign(1);
    });
    atomicStore(pending, allocated);
  });

  private placePage = Fn<
    [freeSlot: Node<"uint">, column: Node<"uint">, slice: Node<"uint">],
    void
  >(([freeSlot, column, slice]) => {
    const slot = freeSlot.toVar();
    const record = this.records.element(slot);
    const oldPage = record.toVar();
    If(oldPage.w.notEqual(FREE_LEVEL), () => {
      const oldColumn = getColumn(oldPage.xyz, oldPage.w);
      this.removePage(oldColumn, oldPage.z);
    });
    const key = getPageKey(column, slice).toVar();
    const level = column.div(SHADOW_COLUMNS_PER_LEVEL);
    this.table.element(key).assign(slot);
    atomicOr(this.casterPages.element(column), uint(1).shiftLeft(slice));
    record.assign(uvec4(getWindowPage(key), level));
  }, "void");

  private clearPages = Fn(() => {
    // pages past the free slots never got one
    const newCount = atomicLoad(this.counters.element(NEW_COUNT)).toVar();
    const freeCount = this.getFreeSlotCount().toVar();
    const hasRoom = newCount.lessThan(freeCount);
    Loop(
      {
        start: workgroupId.x,
        end: hasRoom.select(newCount, freeCount),
        type: "uint",
        update: CLEAR_WORKGROUPS,
      },
      ({ i: job }) => {
        const firstValue = this.getFreeSlot(job).mul(VALUES_PER_PAGE).toVar();
        Loop(
          {
            start: localId.x,
            end: uint(VALUES_PER_PAGE),
            type: "uint",
            update: CLEAR_WORKGROUP_SIZE,
          },
          ({ i: value }) => {
            const texel = this.texels.element(firstValue.add(value));
            atomicStore(texel, EMPTY_TEXEL);
          },
        );
      },
    );
  });
}

// texel counts from the apron
export const getTexelIndex = Fn<
  [slot: Node<"uint">, texel: Node<"uvec2">],
  Node<"uint">
>(([slot, texel]) => {
  const row = texel.y.mul(SHADOW_STORED_PAGE_TEXELS);
  return slot.mul(VALUES_PER_PAGE).add(row).add(texel.x);
});

const getTileIndex = Fn<
  [slot: Node<"uint">, tile: Node<"uvec2">],
  Node<"uint">
>(([slot, tile]) => {
  const firstTile = slot.mul(VALUES_PER_PAGE).add(TEXELS_PER_PAGE);
  return firstTile.add(tile.y.mul(TILES_ACROSS)).add(tile.x);
});

// 0 -> the end of the slice toward the sun, 1 -> the other end
export const getSlicePosition = Fn<[texel: Node<"uint">], Node<"float">>(
  ([texel]) =>
    float(texel.shiftRight(POINTS_PER_TEXEL)).div(LAST_DISTANCE_STEP),
);

export const getCoveredPoints = Fn<[texel: Node<"uint">], Node<"uint">>(
  ([texel]) => texel.bitAnd(ALL_POINTS),
);

// how much of a texel the points cover
export const getCoverage = Fn<[points: Node<"uint">], Node<"float">>(
  ([points]) => {
    const count = uint(0).toVar();
    count.assign(countOneBits(points));
    return float(count).div(POINTS_PER_TEXEL);
  },
);

export const createReadView = <T extends "uint" | "uvec2" | "uvec4" | "vec4">(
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

const createTexelAttribute = () => {
  const count = SHADOW_POOL_CAPACITY * VALUES_PER_PAGE;
  const attribute = createAttribute(count, 1, "texels");
  // slot 0 is the page without casters
  attribute.array.fill(EMPTY_TEXEL, 0, VALUES_PER_PAGE);
  return attribute;
};

const createRecordAttribute = () => {
  const attribute = createAttribute(SHADOW_POOL_CAPACITY, 4, "records");
  attribute.array.fill(FREE_LEVEL);
  return attribute;
};
