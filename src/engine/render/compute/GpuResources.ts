import type {
  StorageBufferAttribute,
  StorageInstancedBufferAttribute,
} from "three/webgpu";

type GpuBuffer = StorageBufferAttribute | StorageInstancedBufferAttribute;

export class GpuResources {
  private readonly buffers: Set<GpuBuffer>;

  constructor(...buffers: GpuBuffer[]) {
    this.buffers = new Set(buffers);
  }

  dispose() {
    for (const buffer of this.buffers) buffer.dispose();
    this.buffers.clear();
  }
}
