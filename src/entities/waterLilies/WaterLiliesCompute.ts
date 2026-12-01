import {
  Fn,
  instanceIndex,
  instancedArray,
  storage,
  uint,
  vec4,
} from "three/tsl";
import {
  StorageBufferAttribute,
  type BufferGeometry,
  type Node,
  type StorageBufferNode,
} from "three/webgpu";
import type { WaterRipples } from "../water/WaterRipples";
import { getLilyPosition } from "./WaterLilyPadsMaterial";

export class WaterLiliesCompute {
  // x -> pad vertex x
  // y -> animated pad vertex height
  // z -> pad vertex z
  // w -> homogeneous coordinate
  readonly data1;
  // x -> stem vertex x
  // y -> animated stem vertex height
  // z -> stem vertex z
  // w -> homogeneous coordinate
  readonly data2;
  readonly computeUpdate;
  readonly padVertexCount: number;
  readonly stemVertexCount: number;
  readonly matrices: StorageBufferAttribute;
  private readonly matrixColumns;
  private readonly ripples: WaterRipples;

  constructor(
    lilyCount: number,
    padGeometry: BufferGeometry,
    stemGeometry: BufferGeometry,
    ripples: WaterRipples,
  ) {
    this.ripples = ripples;
    this.padVertexCount = padGeometry.getAttribute("position").count;
    this.stemVertexCount = stemGeometry.getAttribute("position").count;
    const padPositionCount = lilyCount * this.padVertexCount;
    const stemPositionCount = lilyCount * this.stemVertexCount;
    this.data1 = instancedArray(padPositionCount, "vec4");
    this.data2 = instancedArray(stemPositionCount, "vec4");
    this.matrices = new StorageBufferAttribute(
      new Float32Array(lilyCount * 16),
      4,
    );
    this.matrices.name = "water lilies matrices";
    this.matrixColumns = storage(this.matrices, "vec4", lilyCount * 4);

    const padSource = createSourcePositions(padGeometry);
    const stemSource = createSourcePositions(stemGeometry);
    const animateVertices = Fn(this.animateVertices);
    const animatePads = animateVertices(
      padSource,
      uint(this.padVertexCount),
      this.data1,
    ).compute(padPositionCount);
    const animateStems = animateVertices(
      stemSource,
      uint(this.stemVertexCount),
      this.data2,
    ).compute(stemPositionCount);
    this.computeUpdate = [animatePads, animateStems];
  }

  private animateVertices = ([
    sourcePositions,
    vertexCount,
    animatedPositions,
  ]: [
    sourcePositions: StorageBufferNode<"vec3">,
    vertexCount: Node<"uint">,
    animatedPositions: StorageBufferNode<"vec4">,
  ]) => {
    const { matrixColumns, ripples } = this;
    const vertex = instanceIndex.mod(vertexCount);
    const lily = instanceIndex.div(vertexCount);
    const local = sourcePositions.element(vertex).toVar();
    const matrixOffset = lily.mul(4);
    const columnX = matrixColumns.element(matrixOffset).xyz;
    const columnY = matrixColumns.element(matrixOffset.add(1)).xyz;
    const columnZ = matrixColumns.element(matrixOffset.add(2)).xyz;
    const translation = matrixColumns.element(matrixOffset.add(3)).xyz;
    const placed = columnX
      .mul(local.x)
      .add(columnY.mul(local.y))
      .add(columnZ.mul(local.z))
      .add(translation)
      .toVar();
    const rippleHeight = ripples.sampleHeight(placed.xz);
    const animated = getLilyPosition(placed, rippleHeight);
    animatedPositions.element(instanceIndex).assign(vec4(animated, 1));
  };
}

const createSourcePositions = (geometry: BufferGeometry) => {
  const position = geometry.getAttribute("position");
  const attribute = new StorageBufferAttribute(position.array, 3);
  return storage(attribute, "vec3", position.count).toReadOnly();
};
