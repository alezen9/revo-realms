import { IndirectStorageBufferAttribute, type Node } from "three/webgpu";
import {
  atomicAdd,
  atomicMax,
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
} from "three/tsl";
import type { ShadowLayerKind } from "../casters/ShadowCasters";
import {
  getPageKey,
  getRectangleArea,
  getWindowRectangle,
} from "../pages/ShadowClipmap";
import {
  createReadView,
  type ShadowPageAllocation,
} from "../pages/ShadowPageCache";
import { SHADOW_LEVEL_COUNT } from "../shadowConfig";

export const SHADOW_WORK_CAPACITY = 262144;
const MAX_RASTER_WORKGROUPS = 512;
export const CULL_WORKGROUP_SIZE = 64;
const LANES_PER_LEVEL = CULL_WORKGROUP_SIZE / SHADOW_LEVEL_COUNT;
const WORKGROUP_COUNT = 0;
export const PAIR_COUNT = 3;
export const FIRST_PAIR = 4;

export class ShadowClusterCulling {
  // workgroups, 1, 1, pair count, then (slot, cluster) pairs
  readonly queueAttribute;
  private readonly queue;
  readonly readQueue;
  readonly resetQueueNode;

  constructor(private readonly allocation: ShadowPageAllocation) {
    const { kind } = allocation;
    this.queueAttribute = createQueueBuffer(kind);
    const queueCount = this.queueAttribute.count;
    this.queue = storage(this.queueAttribute, "uint", queueCount).toAtomic();
    this.readQueue = createReadView(this.queueAttribute, "uint");
    this.resetQueueNode = this.resetQueue()
      .compute(1, [1])
      .setName(`Shadow ${kind} queue reset`);
  }

  cull = Fn<[bounds: Node<"vec4">, cluster: Node<"uint">], void>(
    ([bounds, cluster]) => {
      const { allocation } = this;
      const level = localId.x.div(LANES_PER_LEVEL).toVar();
      const lane = localId.x.mod(LANES_PER_LEVEL).toVar();
      const rectangle = getWindowRectangle(bounds, level).toVar();
      const pageCount = getRectangleArea(rectangle).toVar();
      const jobCount = allocation.jobCount.toVar();

      If(pageCount.greaterThan(0).and(jobCount.greaterThan(0)), () => {
        // each word covers 32 adjacent pages in a clipmap row
        const firstWord = rectangle.x.div(32).toVar();
        const wordsPerRow = rectangle.z.div(32).sub(firstWord).add(1).toVar();
        const rowCount = rectangle.w.sub(rectangle.y).add(1);
        const wordCount = wordsPerRow.mul(rowCount);

        Loop(
          {
            start: lane,
            end: wordCount,
            type: "uint",
            update: LANES_PER_LEVEL,
          },
          ({ i }) => {
            const x = firstWord.add(i.mod(wordsPerRow)).mul(32).toVar();
            const y = rectangle.y.add(i.div(wordsPerRow));
            const key = getPageKey(level, uvec2(x, y)).toVar();
            const firstBit = rectangle.x
              .greaterThan(x)
              .select(rectangle.x.sub(x), uint(0));
            const end = rectangle.z.sub(x);
            const lastBit = end.lessThan(31).select(end, uint(31));
            const leftMask = uint(0xffffffff).shiftLeft(firstBit);
            const rightMask = uint(0xffffffff).shiftRight(
              uint(31).sub(lastBit),
            );
            const bits = allocation
              .getJobWord(key)
              .bitAnd(leftMask)
              .bitAnd(rightMask)
              .toVar();

            Loop(() => {
              If(bits.equal(0), () => {
                Break();
              });
              const bit = uint(0).toVar();
              bit.assign(countTrailingZeros(bits));
              const slot = allocation.getJobSlot(key.add(bit));
              this.enqueue(slot, cluster);
              bits.assign(bits.bitAnd(bits.sub(1)));
            });
          },
        );
      });
    },
    "void",
  );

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

const createQueueBuffer = (kind: ShadowLayerKind) => {
  const array = new Uint32Array(FIRST_PAIR + SHADOW_WORK_CAPACITY * 2);
  array[1] = 1;
  array[2] = 1;
  const attribute = new IndirectStorageBufferAttribute(array, 1);
  attribute.name = `Shadow ${kind} raster queue`;
  return attribute;
};
