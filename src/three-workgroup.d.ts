import type Node from "three/src/nodes/core/Node.js";
import type { ComputeNode, IndirectStorageBufferAttribute } from "three/webgpu";

declare module "three/src/nodes/core/Node.js" {
  interface NodeExtensions<TNodeType> {
    compute(
      dispatchSize: IndirectStorageBufferAttribute,
      workgroupSize?: number[],
    ): ComputeNode;
  }
}

declare module "three/src/nodes/gpgpu/WorkgroupInfoNode.js" {
  export default interface WorkgroupInfoNode {
    element<TNodeType extends string>(
      indexNode: Node<"uint"> | number,
    ): Node<TNodeType>;
  }
}
