import { Matrix4 } from "three";
import {
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
} from "three/webgpu";
import {
  any,
  Fn,
  If,
  instanceIndex,
  Loop,
  positionGeometry,
  positionLocal,
  storage,
  uint,
  uniform,
  uvec3,
  vec2,
  vec3,
  vec4,
  workgroupId,
} from "three/tsl";
import { createReadView } from "../pages/ShadowPageCache";
import { CULL_WORKGROUP_SIZE } from "../raster/ShadowClusterCulling";
import { ShadowClusterRaster } from "../raster/ShadowClusterRaster";
import { CLUSTERS_PER_BATCH } from "../raster/ShadowRasterQueue";
import type { ShadowCasterGroups } from "./ShadowCasterGroups";
import { readInstanceMatrix, type CasterEntry } from "./ShadowCasters";
import { SHADOW_UV_STEPS, type ShadowGroupContent } from "./shadowClusters";

// farther than any caster, in meters
const FARTHEST_POINT = 1e8;
const BOX_VALUES = 4;

export class ShadowCasterGroup {
  private readonly attributes: StorageBufferAttribute[] = [];
  private readonly hasPositionNode;
  private readonly positionNode;
  private readonly getMaskUv;
  private readonly getWorldPosition;
  private readonly uObjectMatrix;
  private readonly geometry;
  // four columns per instance, first w -> source instance id
  private readonly matrices;
  private readonly readMatrices;
  // 0 -> center
  // 1 -> half size
  // 2 -> previous center
  // 3 -> previous half size
  private readonly boxes;
  private readonly readBoxes;
  private readonly boundsNode;
  private readonly changeNode;
  private readonly markNode;
  private readonly cullNodes: ComputeNode[] = [];
  private readonly raster;
  private readonly instanceMatrix = new Matrix4();
  private readonly objectMatrix = new Matrix4();
  private readonly matrixVersions = new Map<CasterEntry, number>();
  private readonly instances;
  private readonly clusterCount;

  constructor(
    private readonly groups: ShadowCasterGroups,
    content: ShadowGroupContent,
  ) {
    const { firstCaster, instances, clusterLayouts } = content;
    const { mesh, positionNode, getMaskUv = keepUv } = firstCaster;
    this.hasPositionNode = Boolean(positionNode);
    this.positionNode = positionNode ?? positionLocal;
    this.getMaskUv = getMaskUv;
    this.uObjectMatrix = uniform(mesh.matrixWorld);
    this.getWorldPosition = positionNode ? this.deform : this.transform;

    this.instances = instances;
    this.clusterCount = clusterLayouts.length / 4;
    this.geometry = this.createGeometryBuffers(content);
    this.matrices = this.createVectors(instances.length * 4, "matrices");
    this.readMatrices = createReadView(this.matrices, "vec4");

    const bounds = this.createVectors(this.clusterCount * BOX_VALUES, "boxes");
    this.boxes = storage(bounds, "vec4", bounds.count);
    this.readBoxes = createReadView(bounds, "vec4");

    const projectBounds = positionNode
      ? this.projectVertices
      : this.projectBoxes;
    const threadCount = this.clusterCount * CULL_WORKGROUP_SIZE;
    this.boundsNode = projectBounds()
      .compute(this.clusterCount, [64])
      .setName("Shadow bounds");
    this.changeNode = this.markChanges()
      .compute(threadCount, [CULL_WORKGROUP_SIZE])
      .setName("Shadow mark changed pages");
    this.markNode = this.markDrawn()
      .compute(threadCount, [CULL_WORKGROUP_SIZE])
      .setName("Shadow mark drawn pages");
    this.raster = new ShadowClusterRaster(this, groups);
    this.createCullNodes();
  }

  private createGeometryBuffers(content: ShadowGroupContent) {
    const { vertices, clusterData, clusterLayouts, clusterBounds } = content;
    return {
      // xyz -> rest position
      // w -> packed uv
      vertices: this.createReadBuffer(vertices, "vec4", "vertices"),
      // vertex indices followed by triangles packed a | b << 8 | c << 16
      clusterData: this.createReadBuffer(clusterData, "uint", "cluster data"),
      // x -> instance
      // y -> cluster data offset
      // z -> cluster index
      // w -> triangles | vertices << 8 | mask << 16
      clusters: this.createReadBuffer(clusterLayouts, "uvec4", "clusters"),
      // 0 -> rest minimum
      // 1 -> rest maximum
      clusterBounds: this.createReadBuffer(clusterBounds, "vec4", "bounds"),
    };
  }

  private syncMatrices() {
    const { instances, matrices, objectMatrix, instanceMatrix } = this;
    let hasChanged = false;
    for (let index = 0; index < instances.length; index++) {
      const { caster, id } = instances[index];
      if (this.matrixVersions.get(caster) === caster.matrixVersion) continue;
      if (this.hasPositionNode) objectMatrix.identity();
      else objectMatrix.copy(caster.worldMatrix);
      if (caster.instanceMatrix) {
        readInstanceMatrix(caster, id, instanceMatrix);
        objectMatrix.multiply(instanceMatrix);
      }
      matrices.array.set(objectMatrix.elements, index * 16);
      matrices.array[index * 16 + 3] = id;
      hasChanged = true;
    }
    if (!hasChanged) return false;
    matrices.needsUpdate = true;
    for (const { caster } of instances)
      this.matrixVersions.set(caster, caster.matrixVersion);
    return true;
  }

  collectBounds(nodes: ComputeNode[]) {
    if (!this.clusterCount) return;
    // a position node can move its vertices on any frame
    const hasNewMatrices = this.syncMatrices();
    if (hasNewMatrices || this.hasPositionNode)
      nodes.push(this.boundsNode, this.changeNode);
  }

  collectMarks(nodes: ComputeNode[]) {
    if (this.clusterCount) nodes.push(this.markNode);
  }

  collectRaster(nodes: ComputeNode[]) {
    if (!this.clusterCount) return;
    for (const cullNode of this.cullNodes)
      nodes.push(this.groups.queue.resetNode, cullNode, this.raster.node);
  }

  dispose() {
    this.boundsNode.dispose();
    this.changeNode.dispose();
    this.markNode.dispose();
    for (const node of this.cullNodes) node.dispose();
    this.raster.node.dispose();
    for (const attribute of this.attributes) attribute.dispose();
  }

  getCluster = Fn<[cluster: Node<"uint">], Node<"uvec4">>(([cluster]) =>
    this.geometry.clusters.element(cluster),
  );

  getVertexIndex = Fn<
    [dataOffset: Node<"uint">, localVertex: Node<"uint">],
    Node<"uint">
  >(([dataOffset, localVertex]) =>
    this.geometry.clusterData.element(dataOffset.add(localVertex)),
  );

  getTriangle = Fn<
    [
      dataOffset: Node<"uint">,
      vertexCount: Node<"uint">,
      triangle: Node<"uint">,
    ],
    Node<"uvec3">
  >(([dataOffset, vertexCount, triangle]) => {
    const triangleOffset = dataOffset.add(vertexCount).add(triangle);
    const packed = this.geometry.clusterData.element(triangleOffset).toVar();
    const first = packed.bitAnd(255);
    const second = packed.shiftRight(8).bitAnd(255);
    const third = packed.shiftRight(16).bitAnd(255);
    return uvec3(first, second, third);
  });

  getVertex = Fn<
    [instance: Node<"uint">, vertexIndex: Node<"uint">],
    Node<"vec3">
  >(([instance, vertexIndex]) => {
    const local = this.geometry.vertices.element(vertexIndex).xyz;
    return this.getWorldPosition(instance, local);
  });

  getVertexUv = Fn<
    [instance: Node<"uint">, vertexIndex: Node<"uint">],
    Node<"vec2">
  >(([instance, vertexIndex]) => {
    const packed = this.geometry.vertices.element(vertexIndex).w;
    const v = packed.div(SHADOW_UV_STEPS).floor();
    const u = packed.sub(v.mul(SHADOW_UV_STEPS));
    const uv = vec2(u, v).div(SHADOW_UV_STEPS - 1);
    return this.getMaskUv(uv, this.getSourceInstance(instance));
  });

  private createReadBuffer<T extends "uint" | "vec4" | "uvec4">(
    array: Float32Array | Uint32Array,
    type: T,
    name: string,
  ) {
    const itemSize = type === "uint" ? 1 : 4;
    const attribute = this.createBuffer(array, itemSize, name);
    return createReadView(attribute, type);
  }

  private createVectors(count: number, name: string) {
    return this.createBuffer(new Float32Array(count * 4), 4, name);
  }

  private createBuffer(
    array: Float32Array | Uint32Array,
    itemSize: number,
    name: string,
  ) {
    const attribute = new StorageBufferAttribute(array, itemSize);
    attribute.name = `Shadow caster ${name}`;
    this.attributes.push(attribute);
    return attribute;
  }

  private createCullNodes() {
    const { clusterCount, cullNodes } = this;
    for (let first = 0; first < clusterCount; first += CLUSTERS_PER_BATCH) {
      const batchSize = Math.min(CLUSTERS_PER_BATCH, clusterCount - first);
      const node = this.cullBatch(uint(first))
        .compute(batchSize * CULL_WORKGROUP_SIZE, [CULL_WORKGROUP_SIZE])
        .setName("Shadow cull");
      cullNodes.push(node);
    }
  }

  private markChanges = Fn(() => {
    const { culling } = this.groups;
    const firstValue = workgroupId.x.mul(BOX_VALUES).toVar();
    const center = this.readBoxes.element(firstValue).xyz.toVar();
    const halfSize = this.readBoxes.element(firstValue.add(1)).xyz.toVar();
    const oldCenter = this.readBoxes.element(firstValue.add(2)).xyz.toVar();
    const oldHalfSize = this.readBoxes.element(firstValue.add(3)).xyz.toVar();
    const hasMoved = any(center.notEqual(oldCenter));
    const hasSizeChanged = any(halfSize.notEqual(oldHalfSize));
    If(hasMoved.or(hasSizeChanged), () => {
      culling.markMoved(center, halfSize, oldCenter, oldHalfSize);
    });
  });

  private markDrawn = Fn(() => {
    const firstValue = workgroupId.x.mul(BOX_VALUES).toVar();
    const center = this.readBoxes.element(firstValue).xyz.toVar();
    const halfSize = this.readBoxes.element(firstValue.add(1)).xyz.toVar();
    this.groups.culling.markDrawn(center, halfSize);
  });

  private cullBatch = Fn<[firstCluster: Node<"uint">], void>(
    ([firstCluster]) => {
      const cluster = firstCluster.add(workgroupId.x).toVar();
      const firstValue = cluster.mul(BOX_VALUES).toVar();
      const center = this.readBoxes.element(firstValue).xyz.toVar();
      const halfSize = this.readBoxes.element(firstValue.add(1)).xyz.toVar();
      this.groups.culling.cull(center, halfSize, cluster);
    },
  );

  private transform = Fn<
    [instance: Node<"uint">, local: Node<"vec3">],
    Node<"vec3">
  >(([instance, local]) => {
    const start = instance.mul(4).toVar();
    const columnX = this.readMatrices.element(start).xyz;
    const columnY = this.readMatrices.element(start.add(1)).xyz;
    const columnZ = this.readMatrices.element(start.add(2)).xyz;
    const translation = this.readMatrices.element(start.add(3)).xyz;
    const scaledX = columnX.mul(local.x);
    const scaledY = columnY.mul(local.y);
    const scaledZ = columnZ.mul(local.z);
    return scaledX.add(scaledY).add(scaledZ).add(translation);
  });

  private getSourceInstance = Fn<[instance: Node<"uint">], Node<"uint">>(
    ([instance]) => uint(this.readMatrices.element(instance.mul(4)).w),
  );

  // instance matrix, position node, object matrix: the order three draws them in
  private deform = Fn<
    [instance: Node<"uint">, local: Node<"vec3">],
    Node<"vec3">
  >(([instance, local]) => {
    const placed = this.transform(instance, local);
    const sourceInstance = this.getSourceInstance(instance);
    const deformed = this.positionNode.context({
      overrideNodes: new Map<Node, () => Node>([
        [instanceIndex, () => sourceInstance],
        [positionLocal, () => placed],
        [positionGeometry, () => local],
      ]),
    });
    return this.uObjectMatrix.mul(vec4(deformed, 1)).xyz;
  });

  // three builds a position node once per shader, so one loop reads every vertex
  private projectVertices = Fn(() => {
    const layout = this.getCluster(instanceIndex).toVar();
    const vertexCount = layout.w.shiftRight(8).bitAnd(255);
    const minimum = vec3(FARTHEST_POINT).toVar();
    const maximum = vec3(-FARTHEST_POINT).toVar();
    Loop({ start: 0, end: vertexCount, type: "uint" }, ({ i }) => {
      const vertexIndex = this.getVertexIndex(layout.y, i);
      const world = this.getVertex(layout.x, vertexIndex).toVar();
      minimum.assign(minimum.min(world));
      maximum.assign(maximum.max(world));
    });
    const center = minimum.add(maximum).mul(0.5);
    const halfSize = maximum.sub(minimum).mul(0.5);
    this.writeBox(center, halfSize);
  });

  private projectBoxes = Fn(() => {
    const layout = this.getCluster(instanceIndex).toVar();
    const instance = layout.x;
    const boundsIndex = layout.z.mul(2);
    const { clusterBounds } = this.geometry;
    const minimum = clusterBounds.element(boundsIndex).xyz.toVar();
    const maximum = clusterBounds.element(boundsIndex.add(1)).xyz.toVar();
    const center = this.transform(instance, minimum.add(maximum).mul(0.5));
    const restHalfSize = maximum.sub(minimum).mul(0.5).toVar();
    const firstColumn = instance.mul(4).toVar();
    const columnX = this.readMatrices.element(firstColumn).xyz;
    const columnY = this.readMatrices.element(firstColumn.add(1)).xyz;
    const columnZ = this.readMatrices.element(firstColumn.add(2)).xyz;
    const halfSize = columnX
      .abs()
      .mul(restHalfSize.x)
      .add(columnY.abs().mul(restHalfSize.y))
      .add(columnZ.abs().mul(restHalfSize.z));
    this.writeBox(center, halfSize);
  });

  private writeBox = Fn<[center: Node<"vec3">, halfSize: Node<"vec3">], void>(
    ([center, halfSize]) => {
      const { boxes } = this;
      const start = instanceIndex.mul(BOX_VALUES).toVar();
      boxes.element(start.add(2)).assign(boxes.element(start));
      boxes.element(start.add(3)).assign(boxes.element(start.add(1)));
      boxes.element(start).assign(vec4(center, 0));
      boxes.element(start.add(1)).assign(vec4(halfSize, 0));
    },
    "void",
  );
}

const keepUv = Fn<[uv: Node<"vec2">, instance: Node<"uint">], Node<"vec2">>(
  ([uv]) => uv,
);
