import { InstancedMesh, type StorageBufferNode, type Node } from "three/webgpu";
import {
  Fn,
  instanceIndex,
  positionGeometry,
  positionLocal,
  uint,
  uniform,
  vec4,
} from "three/tsl";
import type { CasterEntry } from "./ShadowCasters";

export class ShadowTransforms {
  readonly positionNode;
  readonly instancedObjectMatrix;

  constructor(
    private readonly readMatrices: StorageBufferNode<"vec4">,
    caster: CasterEntry,
  ) {
    const { mesh, positionNode } = caster;

    this.positionNode = positionNode;
    const hasInstancedPosition = positionNode && mesh instanceof InstancedMesh;
    this.instancedObjectMatrix = hasInstancedPosition
      ? uniform(mesh.matrixWorld)
      : undefined;
  }

  transform = Fn<[instance: Node<"uint">, local: Node<"vec3">], Node<"vec3">>(
    ([instance, local]) => {
      const start = instance.mul(4).toVar();
      const columnX = this.readMatrices.element(start).xyz;
      const columnY = this.readMatrices.element(start.add(1)).xyz;
      const columnZ = this.readMatrices.element(start.add(2)).xyz;
      const translation = this.readMatrices.element(start.add(3)).xyz;
      const scaledX = columnX.mul(local.x);
      const scaledY = columnY.mul(local.y);
      const scaledZ = columnZ.mul(local.z);
      return scaledX.add(scaledY).add(scaledZ).add(translation);
    },
  );

  getWorldPosition = Fn<
    [instance: Node<"uint">, local: Node<"vec3">],
    Node<"vec3">
  >(([instance, local]) => {
    const { instancedObjectMatrix, positionNode } = this;
    if (!positionNode) return this.transform(instance, local);
    const input = instancedObjectMatrix
      ? this.transform(instance, local)
      : local;
    const sourceColumn = this.readMatrices.element(instance.mul(4));
    const sourceInstance = uint(sourceColumn.w);
    const deformed = positionNode.context({
      overrideNodes: new Map<Node, () => Node>([
        [instanceIndex, () => sourceInstance],
        [positionLocal, () => input],
        [positionGeometry, () => local],
      ]),
    });
    if (instancedObjectMatrix)
      return instancedObjectMatrix.mul(vec4(deformed, 1)).xyz;
    return this.transform(instance, deformed);
  });
}
