import {
  IndirectStorageBufferAttribute,
  type Node,
  type StorageBufferNode,
} from "three/webgpu";
import {
  atomicAdd,
  atomicLoad,
  atomicMax,
  atomicOr,
  atomicStore,
  Break,
  countTrailingZeros,
  Fn,
  If,
  localId,
  Loop,
  storage,
  uint,
  uvec2,
  uvec3,
} from "three/tsl";
import type { ShadowLayerKind } from "../casters/ShadowCasters";
import { getFirstPage, getLastPage, getPageKey } from "../pages/ShadowClipmap";
import { createReadView, type ShadowPageCache } from "../pages/ShadowPageCache";
import { SHADOW_LEVEL_COUNT, SHADOW_PAGES_PER_WORD } from "../shadowConfig";

export const SHADOW_WORK_CAPACITY = 262144;
const MAX_RASTER_WORKGROUPS = 512;
export const CULL_WORKGROUP_SIZE = 64;
const LANES_PER_LEVEL = CULL_WORKGROUP_SIZE / SHADOW_LEVEL_COUNT;
const ALL_PAGES = 0xffffffff;
const WORKGROUP_COUNT = 0;
export const PAIR_COUNT = 3;
export const FIRST_PAIR = 4;

export class ShadowClusterCulling {
  // workgroups, 1, 1, pair count, then (slot, cluster) pairs
  readonly queueAttribute;
  private readonly queue;
  readonly readQueue;
  readonly resetQueueNode;

  constructor(
    kind: ShadowLayerKind,
    private readonly cache: ShadowPageCache,
    // pages this layer draws when it has casters for them
    private readonly wantedPages: StorageBufferNode<"uint">,
  ) {
    this.queueAttribute = createQueueBuffer(kind);
    const queueCount = this.queueAttribute.count;
    this.queue = storage(this.queueAttribute, "uint", queueCount).toAtomic();
    this.readQueue = createReadView(this.queueAttribute, "uint");
    this.resetQueueNode = this.resetQueue()
      .compute(1, [1])
      .setName(`Shadow ${kind} queue reset`);
  }

  // marks the wanted pages a cluster touches
  markPages = Fn<[minimum: Node<"vec3">, maximum: Node<"vec3">], void>(
    ([minimum, maximum]) => {
      const level = localId.x.div(LANES_PER_LEVEL).toVar();
      const lane = localId.x.mod(LANES_PER_LEVEL);
      const first = getFirstPage(minimum, level).toVar();
      const last = getLastPage(maximum, level).toVar();
      const wordGrid = getWordGrid(first, last).toVar();
      const wordCount = wordGrid.x.mul(wordGrid.y).mul(wordGrid.z);
      Loop(
        { start: lane, end: wordCount, type: "uint", update: LANES_PER_LEVEL },
        ({ i }) => {
          const key = getWordKey(first, wordGrid, level, i);
          const word = key.div(SHADOW_PAGES_PER_WORD).toVar();
          const touchedPages = getTouchedPages(first, last, wordGrid, i);
          const wanted = this.wantedPages.element(word);
          const pages = wanted.bitAnd(touchedPages).toVar();
          If(pages.notEqual(0), () => {
            atomicOr(this.cache.drawnPages.element(word), pages);
          });
        },
      );
    },
    "void",
  );

  // queues the cluster for every page drawn this frame that it touches
  cull = Fn<
    [minimum: Node<"vec3">, maximum: Node<"vec3">, cluster: Node<"uint">],
    void
  >(([minimum, maximum, cluster]) => {
    const level = localId.x.div(LANES_PER_LEVEL).toVar();
    const lane = localId.x.mod(LANES_PER_LEVEL);
    const first = getFirstPage(minimum, level).toVar();
    const last = getLastPage(maximum, level).toVar();
    const wordGrid = getWordGrid(first, last).toVar();
    const wordCount = wordGrid.x.mul(wordGrid.y).mul(wordGrid.z);
    Loop(
      { start: lane, end: wordCount, type: "uint", update: LANES_PER_LEVEL },
      ({ i }) => {
        const key = getWordKey(first, wordGrid, level, i).toVar();
        const word = key.div(SHADOW_PAGES_PER_WORD);
        const touchedPages = getTouchedPages(first, last, wordGrid, i);
        const drawn = atomicLoad(this.cache.drawnPages.element(word));
        const pages = drawn.bitAnd(touchedPages).toVar();
        Loop(() => {
          If(pages.equal(0), () => {
            Break();
          });
          const page = uint(0).toVar();
          page.assign(countTrailingZeros(pages));
          this.enqueue(this.cache.getSlot(key.add(page)), cluster);
          pages.assign(pages.bitAnd(pages.sub(1)));
        });
      },
    );
  }, "void");

  private enqueue = Fn<[slot: Node<"uint">, cluster: Node<"uint">], void>(
    ([slot, cluster]) => {
      const index = atomicAdd(this.queue.element(PAIR_COUNT), 1).toVar();
      If(index.lessThan(MAX_RASTER_WORKGROUPS), () => {
        atomicMax(this.queue.element(WORKGROUP_COUNT), index.add(1));
      });
      const offset = index.mul(2).add(FIRST_PAIR);
      atomicStore(this.queue.element(offset), slot);
      atomicStore(this.queue.element(offset.add(1)), cluster);
    },
    "void",
  );

  private resetQueue = Fn(() => {
    atomicStore(this.queue.element(WORKGROUP_COUNT), 0);
    atomicStore(this.queue.element(PAIR_COUNT), 0);
  });
}

// a word holds 32 neighbouring pages of a row
// x -> words per row, y -> rows, z -> slices
const getWordGrid = Fn<
  [first: Node<"uvec3">, last: Node<"uvec3">],
  Node<"uvec3">
>(([first, last]) => {
  const firstWord = first.x.div(SHADOW_PAGES_PER_WORD);
  const lastWord = last.x.div(SHADOW_PAGES_PER_WORD);
  const rows = last.yz.sub(first.yz).add(1);
  const grid = uvec3(lastWord.sub(firstWord).add(1), rows);
  const isOutside = last.x
    .lessThan(first.x)
    .or(last.y.lessThan(first.y))
    .or(last.z.lessThan(first.z));
  return isOutside.select(uvec3(0), grid);
});

const getWordKey = Fn<
  [
    first: Node<"uvec3">,
    wordGrid: Node<"uvec3">,
    level: Node<"uint">,
    index: Node<"uint">,
  ],
  Node<"uint">
>(([first, wordGrid, level, index]) => {
  const row = index.div(wordGrid.x).toVar();
  const firstWord = first.x.div(SHADOW_PAGES_PER_WORD);
  const word = firstWord.add(index.mod(wordGrid.x));
  const offset = uvec2(row.mod(wordGrid.y), row.div(wordGrid.y));
  const x = word.mul(SHADOW_PAGES_PER_WORD);
  return getPageKey(uvec3(x, first.yz.add(offset)), level);
});

const getTouchedPages = Fn<
  [
    first: Node<"uvec3">,
    last: Node<"uvec3">,
    wordGrid: Node<"uvec3">,
    index: Node<"uint">,
  ],
  Node<"uint">
>(([first, last, wordGrid, index]) => {
  const column = index.mod(wordGrid.x).toVar();
  const isFirstWord = column.equal(0);
  const isLastWord = column.add(1).equal(wordGrid.x);
  const pagesBefore = first.x.mod(SHADOW_PAGES_PER_WORD);
  const lastPage = last.x.mod(SHADOW_PAGES_PER_WORD);
  const pagesAfter = uint(SHADOW_PAGES_PER_WORD - 1).sub(lastPage);
  const skippedStart = isFirstWord.select(pagesBefore, uint(0));
  const skippedEnd = isLastWord.select(pagesAfter, uint(0));
  const fromStart = uint(ALL_PAGES).shiftLeft(skippedStart);
  const untilEnd = uint(ALL_PAGES).shiftRight(skippedEnd);
  return fromStart.bitAnd(untilEnd);
});

const createQueueBuffer = (kind: ShadowLayerKind) => {
  const array = new Uint32Array(FIRST_PAIR + SHADOW_WORK_CAPACITY * 2);
  array[1] = 1;
  array[2] = 1;
  const attribute = new IndirectStorageBufferAttribute(array, 1);
  attribute.name = `Shadow ${kind} raster queue`;
  return attribute;
};
