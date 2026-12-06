import { IndirectStorageBufferAttribute, type Node } from "three/webgpu";
import { atomicAdd, atomicMax, atomicStore, Fn, If, storage } from "three/tsl";

export const SHADOW_WORK_CAPACITY = 262144;
const MAX_RASTER_WORKGROUPS = 128;
const WORKGROUP_COUNT_INDEX = 0;
const PAIR_COUNT_INDEX = 3;
const FIRST_PAIR_INDEX = 4;
const PAIR_WORDS = 2;

const createWorkBuffer = () => {
  const data = new Uint32Array(
    FIRST_PAIR_INDEX + SHADOW_WORK_CAPACITY * PAIR_WORDS,
  );
  data[1] = 1;
  data[2] = 1;
  return new IndirectStorageBufferAttribute(data, 1);
};

export class RasterWorkQueue {
  readonly attribute = createWorkBuffer();
  private readonly writable = storage(
    this.attribute,
    "uint",
    this.attribute.count,
  ).toAtomic();
  private readonly readable = storage(
    this.attribute,
    "uint",
    this.attribute.count,
  ).toReadOnly();
  readonly workCount = this.readable.element(PAIR_COUNT_INDEX);

  constructor() {
    this.attribute.name = "Shadow raster work and dispatch";
  }

  reset() {
    const node = this.resetWork().compute(1, [1]);
    node.name = "Shadow reset work";
    return node;
  }

  enqueue = Fn<[job: Node<"uint">, cluster: Node<"uint">], void>(
    ([job, cluster]) => {
      const index = atomicAdd(
        this.writable.element(PAIR_COUNT_INDEX),
        1,
      ).toVar();
      If(index.lessThan(MAX_RASTER_WORKGROUPS), () => {
        atomicMax(this.writable.element(WORKGROUP_COUNT_INDEX), index.add(1));
      });
      const offset = index.mul(PAIR_WORDS).add(FIRST_PAIR_INDEX);
      atomicStore(this.writable.element(offset), job);
      atomicStore(this.writable.element(offset.add(1)), cluster);
    },
    "void",
  );

  getJob(index: Node<"uint">) {
    return this.readable.element(index.mul(PAIR_WORDS).add(FIRST_PAIR_INDEX));
  }

  getCluster(index: Node<"uint">) {
    return this.readable.element(
      index.mul(PAIR_WORDS).add(FIRST_PAIR_INDEX + 1),
    );
  }

  dispose() {
    this.attribute.dispose();
  }

  private resetWork = Fn(() => {
    atomicStore(this.writable.element(WORKGROUP_COUNT_INDEX), 0);
    atomicStore(this.writable.element(PAIR_COUNT_INDEX), 0);
  });
}
