import { StorageBufferAttribute, type Node } from "three/webgpu";
import { atomicAdd, atomicStore, Fn, storage } from "three/tsl";

export const VSM_WORK_CAPACITY = 262144;
export const VSM_RASTER_WORKGROUPS = 128;

export class VSMWorkQueue {
  private attribute = new StorageBufferAttribute(
    new Uint32Array(1 + VSM_WORK_CAPACITY * 2),
    1,
  );
  private writable = storage(
    this.attribute,
    "uint",
    this.attribute.count,
  ).toAtomic();
  private readable = storage(
    this.attribute,
    "uint",
    this.attribute.count,
  ).toReadOnly();
  readonly workCount = this.readable.element(0);
  constructor() {
    this.attribute.name = "VSM raster work";
  }

  reset() {
    const node = this.resetWork().compute(1, [1]);
    node.name = "VSM reset work";
    return node;
  }

  enqueue = Fn<[job: Node<"uint">, cluster: Node<"uint">], void>(
    ([job, cluster]) => {
      const index = atomicAdd(this.writable.element(0), 1).toVar();
      const offset = index.mul(2).add(1);
      atomicStore(this.writable.element(offset), job);
      atomicStore(this.writable.element(offset.add(1)), cluster);
    },
    "void",
  );

  getJob(index: Node<"uint">) {
    return this.readable.element(index.mul(2).add(1));
  }

  getCluster(index: Node<"uint">) {
    return this.readable.element(index.mul(2).add(2));
  }

  dispose() {
    this.attribute.dispose();
  }

  private resetWork = Fn(() => {
    atomicStore(this.writable.element(0), 0);
  });
}
