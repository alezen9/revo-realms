import type { StorageBufferNode } from "three/webgpu";

type ComputeBufferMap = {
  "expedition-33-flag-positions": StorageBufferNode<"vec4">;
};

type ComputeBufferId = keyof ComputeBufferMap;

export class ComputeBuffers {
  private readonly buffers: Partial<ComputeBufferMap> = {};

  add<Id extends ComputeBufferId>(id: Id, buffer: ComputeBufferMap[Id]) {
    if (this.buffers[id])
      throw new Error(`Compute buffer already added: ${id}`);
    this.buffers[id] = buffer;
    return () => {
      if (this.buffers[id] === buffer) delete this.buffers[id];
    };
  }

  get<Id extends ComputeBufferId>(id: Id) {
    const buffer = this.buffers[id];
    if (!buffer) throw new Error(`Compute buffer not added: ${id}`);
    return buffer;
  }
}

export const computeBuffers = new ComputeBuffers();
