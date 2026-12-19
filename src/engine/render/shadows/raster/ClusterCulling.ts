import { IndirectStorageBufferAttribute, type Node } from "three/webgpu";
import {
  atomicAdd,
  atomicMax,
  atomicStore,
  Fn,
  If,
  localId,
  Loop,
  storage,
} from "three/tsl";
import type { ShadowLayerKind } from "../casters/ShadowCasters";
import { getPageCoordinate, getPageSize } from "../pages/ShadowClipmap";
import { SHADOW_PAGES_PER_LEVEL } from "../shadowConfig";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import { createReadView } from "../pages/ShadowPagePool";

export const SHADOW_WORK_CAPACITY = 262144;
const MAX_RASTER_WORKGROUPS = 128;
export const CULL_WORKGROUP_SIZE = 64;
const WORKGROUP_COUNT = 0;
export const PAIR_COUNT = 3;
export const FIRST_PAIR = 4;

export class ClusterCulling {
  // workgroups, 1, 1, pair count, then (slot, cluster) pairs
  readonly queueAttribute;
  private readonly queue;
  readonly readQueue;
  readonly resetQueueNode;

  constructor(private readonly layer: ShadowPageCache) {
    const { kind } = layer;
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
      const jobCount = this.layer.jobCount.toVar();
      Loop(
        {
          start: localId.x,
          end: jobCount,
          type: "uint",
          update: CULL_WORKGROUP_SIZE,
        },
        ({ i }) => {
          const slot = this.layer.jobs.element(i).toVar();
          const record = this.layer.readRecords.element(slot);
          If(isRecordInBounds(bounds, record), () => {
            this.enqueue(slot, cluster);
          });
        },
      );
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

const isRecordInBounds = Fn<
  [bounds: Node<"vec4">, record: Node<"uvec4">],
  Node<"bool">
>(([bounds, record]) => {
  const pageSize = getPageSize(record.z.div(SHADOW_PAGES_PER_LEVEL)).toVar();
  const first = getPageCoordinate(bounds.xy.div(pageSize));
  const last = getPageCoordinate(bounds.zw.div(pageSize));
  const isPastFirst = record.x
    .greaterThanEqual(first.x)
    .and(record.y.greaterThanEqual(first.y));
  const isBeforeLast = record.x
    .lessThanEqual(last.x)
    .and(record.y.lessThanEqual(last.y));
  return isPastFirst.and(isBeforeLast);
});
