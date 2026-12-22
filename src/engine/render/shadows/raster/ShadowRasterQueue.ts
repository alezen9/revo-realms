import { IndirectStorageBufferAttribute, type Node } from "three/webgpu";
import {
  atomicAdd,
  atomicMax,
  atomicStore,
  Fn,
  If,
  storage,
  uint,
} from "three/tsl";
import { createReadView } from "../pages/ShadowPageCache";
import { SHADOW_POOL_CAPACITY } from "../shadowConfig";

// clusters culled at once
export const CLUSTERS_PER_BATCH = 2048;
const PAIR_CAPACITY = 2 ** 16;
const MAX_WORKGROUPS = 512;
const WORKGROUP_COUNT = 0;
const PAIR_COUNT = 3;
const FIRST_PAIR = 4;

// the clusters to draw and the page each one goes to, refilled for every batch
export class ShadowRasterQueue {
  // 0 -> workgroups
  // 1, 2 -> single row and layer
  // 3 -> pair count
  // pair -> cluster * pool capacity + slot
  readonly attribute = createQueueAttribute();
  readonly resetNode;
  private readonly values;
  private readonly readValues;

  constructor() {
    const { attribute } = this;
    this.values = storage(attribute, "uint", attribute.count).toAtomic();
    this.readValues = createReadView(attribute, "uint");
    this.resetNode = this.reset().compute(1, [1]).setName("Shadow queue reset");
  }

  add = Fn<[slot: Node<"uint">, cluster: Node<"uint">], void>(
    ([slot, cluster]) => {
      const index = atomicAdd(this.values.element(PAIR_COUNT), 1).toVar();
      If(index.lessThan(MAX_WORKGROUPS), () => {
        atomicMax(this.values.element(WORKGROUP_COUNT), index.add(1));
      });
      If(index.lessThan(PAIR_CAPACITY), () => {
        const pair = cluster.mul(SHADOW_POOL_CAPACITY).add(slot);
        atomicStore(this.values.element(index.add(FIRST_PAIR)), pair);
      });
    },
    "void",
  );

  getPairCount = Fn<[], Node<"uint">>(() => {
    const count = this.readValues.element(uint(PAIR_COUNT)).toVar();
    return count.lessThan(PAIR_CAPACITY).select(count, uint(PAIR_CAPACITY));
  });

  getPair = Fn<[index: Node<"uint">], Node<"uint">>(([index]) =>
    this.readValues.element(index.add(FIRST_PAIR)),
  );

  private reset = Fn(() => {
    atomicStore(this.values.element(WORKGROUP_COUNT), 0);
    atomicStore(this.values.element(PAIR_COUNT), 0);
  });
}

export const getPairSlot = Fn<[pair: Node<"uint">], Node<"uint">>(([pair]) =>
  pair.mod(SHADOW_POOL_CAPACITY),
);

export const getPairCluster = Fn<[pair: Node<"uint">], Node<"uint">>(([pair]) =>
  pair.div(SHADOW_POOL_CAPACITY),
);

const createQueueAttribute = () => {
  const values = new Uint32Array(FIRST_PAIR + PAIR_CAPACITY);
  values[1] = 1;
  values[2] = 1;
  const attribute = new IndirectStorageBufferAttribute(values, 1);
  attribute.name = "Shadow raster queue";
  return attribute;
};
