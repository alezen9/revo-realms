import { Matrix4 } from "three";
import {
  InstancedMesh,
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
} from "three/webgpu";
import {
  bool,
  context,
  float,
  Fn,
  instanceIndex,
  Loop,
  positionGeometry,
  positionLocal,
  storage,
  uint,
  uniform,
  uvec2,
  uvec3,
  vec2,
  vec3,
  vec4,
  workgroupId,
} from "three/tsl";
import { getLightPosition } from "../pages/ShadowClipmap";
import { createReadView } from "../pages/ShadowPageCache";
import {
  CULL_WORKGROUP_SIZE,
  SHADOW_WORK_CAPACITY,
} from "../raster/ShadowClusterCulling";
import { ShadowClusterRaster } from "../raster/ShadowClusterRaster";
import { SHADOW_POOL_CAPACITY } from "../shadowConfig";
import type { ShadowLayer } from "../ShadowLayer";
import { readInstanceMatrix, type CasterEntry } from "./ShadowCasters";
import {
  nextBufferCapacity,
  SHADOW_MASK_SIZE,
  SHADOW_MASK_WORDS,
  SHADOW_UV_STEPS,
  type ShadowGroupContent,
} from "./shadowClusters";

export class ShadowCasterGroup {
  readonly hasMasks;
  private readonly attributes: StorageBufferAttribute[] = [];
  private readonly masks;
  private readonly maskWords;
  private readonly rowCapacity;
  private readonly positionNode;
  private readonly getMaskUv;
  private readonly instancedObjectMatrix;
  // xyz -> rest position, w -> packed uv
  private readonly vertices;
  // mask bits first, then per cluster: vertex indices, then triangles packed a | b << 8 | c << 16
  private readonly data;
  // two per cluster: rest min, then rest max
  private readonly clusterBounds;
  // x -> instance, y -> data offset, z -> cluster, w -> triangles | vertices << 8 | mask << 16
  private readonly rows;
  // four columns per instance, first w -> source instance id
  private readonly matrices;
  // two per cluster: light space min, then light space max
  private readonly projectedBounds;
  private readonly readVertices;
  private readonly readData;
  private readonly writeData;
  private readonly readClusterBounds;
  private readonly readRows;
  private readonly readMatrices;
  private readonly readProjectedBounds;
  private readonly writeProjectedBounds;
  private readonly boundsNode;
  private readonly markNode;
  private readonly bakeNodes;
  private readonly cullNodes: ComputeNode[] = [];
  private readonly raster;
  private readonly clustersPerBatch;
  private readonly instanceMatrix = new Matrix4();
  private readonly objectMatrix = new Matrix4();
  private readonly matrixVersions = new Map<CasterEntry, number>();
  private instances: ShadowGroupContent["instances"] = [];
  private rowCount = 0;
  private hasPendingBake = true;
  private hasDirtyBounds = true;

  constructor(
    private readonly layer: ShadowLayer,
    content: ShadowGroupContent,
  ) {
    const { casters, masks, vertices, data, bounds, rows, instances } = content;
    const { mesh, positionNode, getMaskUv } = casters[0];
    const hasInstancedPosition = positionNode && mesh instanceof InstancedMesh;
    this.positionNode = positionNode;
    this.getMaskUv = getMaskUv;
    this.instancedObjectMatrix = hasInstancedPosition
      ? uniform(mesh.matrixWorld)
      : undefined;
    this.masks = masks;
    this.hasMasks = masks.length > 0;
    this.maskWords = masks.length * SHADOW_MASK_WORDS;
    this.rowCapacity = nextBufferCapacity(rows.length / 4);
    this.clustersPerBatch = Math.floor(
      SHADOW_WORK_CAPACITY / SHADOW_POOL_CAPACITY,
    );

    this.vertices = this.createBuffer(vertices.length, 4, "float", "vertices");
    this.data = this.createBuffer(
      this.maskWords + data.length,
      1,
      "uint",
      "data",
    );
    this.clusterBounds = this.createBuffer(bounds.length, 4, "float", "bounds");
    this.rows = this.createBuffer(this.rowCapacity * 4, 4, "uint", "rows");
    const matrixCount = nextBufferCapacity(instances.length) * 16;
    this.matrices = this.createBuffer(matrixCount, 4, "float", "matrices");
    const boundsCount = this.rowCapacity * 2 * 4;
    this.projectedBounds = this.createBuffer(
      boundsCount,
      4,
      "float",
      "light bounds",
    );

    this.readVertices = createReadView(this.vertices, "vec4");
    this.readData = createReadView(this.data, "uint");
    this.writeData = storage(this.data, "uint", this.data.count);
    this.readClusterBounds = createReadView(this.clusterBounds, "vec4");
    this.readRows = createReadView(this.rows, "uvec4");
    this.readMatrices = createReadView(this.matrices, "vec4");
    this.readProjectedBounds = createReadView(this.projectedBounds, "vec4");
    const projectedCount = this.projectedBounds.count;
    this.writeProjectedBounds = storage(
      this.projectedBounds,
      "vec4",
      projectedCount,
    );

    this.boundsNode = this.projectBounds()
      .compute(1, [64])
      .setName("Shadow bounds");
    this.markNode = this.markPages()
      .compute(CULL_WORKGROUP_SIZE, [CULL_WORKGROUP_SIZE])
      .setName(`Shadow ${layer.kind} mark pages`);
    this.bakeNodes = this.createBakeNodes();
    this.raster = new ShadowClusterRaster(this, layer);
    this.writeContent(content);
  }

  setContent(content: ShadowGroupContent) {
    const { masks, vertices, data, bounds, rows, instances } = content;
    if (content.casters[0].getMaskUv !== this.getMaskUv) return false;
    if (masks.length !== this.masks.length) return false;
    for (let index = 0; index < masks.length; index++) {
      const current = this.masks[index];
      const next = masks[index];
      const isSameNode = current.opacityNode === next.opacityNode;
      if (!isSameNode || current.alphaTest !== next.alphaTest) return false;
    }
    const hasRoom =
      vertices.length <= this.vertices.array.length &&
      this.maskWords + data.length <= this.data.array.length &&
      bounds.length <= this.clusterBounds.array.length &&
      rows.length <= this.rowCapacity * 4 &&
      instances.length * 16 <= this.matrices.array.length;
    if (!hasRoom) return false;
    this.writeContent(content);
    return true;
  }

  syncMatrices(hasSunChanged: boolean) {
    if (hasSunChanged) this.hasDirtyBounds = true;
    const { instances, matrices, objectMatrix, instanceMatrix } = this;
    let hasChanged = false;
    for (let index = 0; index < instances.length; index++) {
      const { caster, id } = instances[index];
      if (this.matrixVersions.get(caster) === caster.matrixVersion) continue;
      objectMatrix.copy(caster.worldMatrix);
      const hasInstanceMatrix = Boolean(caster.instanceMatrix);
      if (hasInstanceMatrix) readInstanceMatrix(caster, id, instanceMatrix);
      if (hasInstanceMatrix && this.instancedObjectMatrix)
        objectMatrix.copy(instanceMatrix);
      else if (hasInstanceMatrix) objectMatrix.multiply(instanceMatrix);
      matrices.array.set(objectMatrix.elements, index * 16);
      matrices.array[index * 16 + 3] = id;
      hasChanged = true;
    }
    if (!hasChanged) return;
    matrices.addUpdateRange(0, instances.length * 16);
    matrices.needsUpdate = true;
    this.hasDirtyBounds = true;
    for (const { caster } of instances)
      this.matrixVersions.set(caster, caster.matrixVersion);
  }

  collectBounds(nodes: ComputeNode[]) {
    if (!this.rowCount) return;
    if (this.hasDirtyBounds || this.positionNode) nodes.push(this.boundsNode);
    this.hasDirtyBounds = false;
  }

  collectMarks(nodes: ComputeNode[]) {
    if (this.rowCount) nodes.push(this.markNode);
  }

  collectRaster(nodes: ComputeNode[]) {
    if (!this.rowCount) return;
    if (this.hasPendingBake) nodes.push(...this.bakeNodes);
    this.hasPendingBake = false;
    for (const cullNode of this.cullNodes)
      nodes.push(this.layer.culling.resetQueueNode, cullNode, this.raster.node);
  }

  dispose() {
    this.boundsNode.dispose();
    this.markNode.dispose();
    for (const node of this.cullNodes) node.dispose();
    for (const node of this.bakeNodes) node.dispose();
    this.raster.node.dispose();
    for (const attribute of this.attributes) attribute.dispose();
  }

  getRow = Fn<[cluster: Node<"uint">], Node<"uvec4">>(([cluster]) =>
    this.readRows.element(cluster),
  );

  getVertexIndex = Fn<
    [dataOffset: Node<"uint">, localVertex: Node<"uint">],
    Node<"uint">
  >(([dataOffset, localVertex]) =>
    this.readData.element(dataOffset.add(localVertex)),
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
    const packed = this.readData.element(triangleOffset).toVar();
    const first = packed.bitAnd(255);
    const second = packed.shiftRight(8).bitAnd(255);
    const third = packed.shiftRight(16).bitAnd(255);
    return uvec3(first, second, third);
  });

  getVertex = Fn<
    [instance: Node<"uint">, vertexIndex: Node<"uint">],
    Node<"vec3">
  >(([instance, vertexIndex]) => {
    const local = this.readVertices.element(vertexIndex).xyz;
    return this.getWorldPosition(instance, local);
  });

  getVertexUv = Fn<
    [instance: Node<"uint">, vertexIndex: Node<"uint">],
    Node<"vec2">
  >(([instance, vertexIndex]) => {
    const packed = this.readVertices.element(vertexIndex).w;
    const v = packed.div(SHADOW_UV_STEPS).floor();
    const u = packed.sub(v.mul(SHADOW_UV_STEPS));
    const uv = vec2(u, v).div(SHADOW_UV_STEPS - 1);
    if (!this.getMaskUv) return uv;
    return this.getMaskUv(uv, this.getSourceInstance(instance));
  });

  isMaskSolid = Fn<[maskId: Node<"uint">, uv: Node<"vec2">], Node<"bool">>(
    ([maskId, uv]) => {
      if (!this.hasMasks) return bool(true);
      const maskTexel = uv.clamp(0, 1).mul(SHADOW_MASK_SIZE);
      const texel = uvec2(maskTexel.min(SHADOW_MASK_SIZE - 1));
      const index = texel.y.mul(SHADOW_MASK_SIZE).add(texel.x).toVar();
      const maskStart = maskId.sub(1).mul(SHADOW_MASK_WORDS);
      const word = this.readData.element(maskStart.add(index.shiftRight(5)));
      return word.shiftRight(index.bitAnd(31)).bitAnd(1).notEqual(0);
    },
  );

  private createBuffer<T extends "float" | "uint">(
    length: number,
    itemSize: number,
    type: T,
    name: string,
  ) {
    const capacity = nextBufferCapacity(Math.max(length, itemSize * 2));
    const array =
      type === "float" ? new Float32Array(capacity) : new Uint32Array(capacity);
    const attribute = new StorageBufferAttribute(array, itemSize);
    attribute.name = `Shadow ${this.layer.kind} ${name}`;
    this.attributes.push(attribute);
    return attribute;
  }

  private createBakeNodes() {
    const nodes: ComputeNode[] = [];
    for (let index = 0; index < this.masks.length; index++) {
      const { opacityNode, alphaTest } = this.masks[index];
      const maskStart = uint(index * SHADOW_MASK_WORDS);
      const threshold = float(alphaTest);
      const node = this.bakeOpacity(maskStart, opacityNode, threshold)
        .compute(SHADOW_MASK_WORDS, [64])
        .setName("Shadow opacity mask");
      nodes.push(node);
    }
    return nodes;
  }

  private writeContent(content: ShadowGroupContent) {
    const { vertices, data, bounds, rows, instances } = content;
    this.vertices.array.set(vertices);
    this.data.array.set(data, this.maskWords);
    this.clusterBounds.array.set(bounds);
    this.rows.array.set(rows);
    this.vertices.needsUpdate = true;
    if (data.length) {
      this.data.addUpdateRange(this.maskWords, data.length);
      this.data.needsUpdate = true;
    }
    this.clusterBounds.needsUpdate = true;
    this.rows.needsUpdate = true;
    this.instances = instances;
    this.matrixVersions.clear();
    this.rowCount = rows.length / 4;
    this.boundsNode.count = this.rowCount;
    this.markNode.count = this.rowCount * CULL_WORKGROUP_SIZE;
    this.syncCullNodes();
    this.hasDirtyBounds = true;
    this.syncMatrices(false);
  }

  private syncCullNodes() {
    const { rowCount, clustersPerBatch, cullNodes } = this;
    const batchCount = Math.ceil(rowCount / clustersPerBatch);
    while (cullNodes.length > batchCount) cullNodes.pop()?.dispose();
    for (let batch = 0; batch < batchCount; batch++) {
      const firstCluster = batch * clustersPerBatch;
      const clusterCount = Math.min(clustersPerBatch, rowCount - firstCluster);
      const threadCount = clusterCount * CULL_WORKGROUP_SIZE;
      if (batch < cullNodes.length) {
        cullNodes[batch].count = threadCount;
        continue;
      }
      const node = this.cullBatch(uint(firstCluster))
        .compute(threadCount, [CULL_WORKGROUP_SIZE])
        .setName(`Shadow ${this.layer.kind} cull`);
      cullNodes.push(node);
    }
  }

  private markPages = Fn(() => {
    const cluster = instanceIndex.div(CULL_WORKGROUP_SIZE).toVar();
    const minimum = this.getLightMinimum(cluster).toVar();
    const maximum = this.getLightMaximum(cluster).toVar();
    this.layer.culling.markPages(minimum, maximum);
  });

  private cullBatch = Fn<[firstCluster: Node<"uint">], void>(
    ([firstCluster]) => {
      const cluster = firstCluster.add(workgroupId.x).toVar();
      const minimum = this.getLightMinimum(cluster).toVar();
      const maximum = this.getLightMaximum(cluster).toVar();
      this.layer.culling.cull(minimum, maximum, cluster);
    },
  );

  private getLightMinimum = Fn<[cluster: Node<"uint">], Node<"vec3">>(
    ([cluster]) => this.readProjectedBounds.element(cluster.mul(2)).xyz,
  );

  private getLightMaximum = Fn<[cluster: Node<"uint">], Node<"vec3">>(
    ([cluster]) => this.readProjectedBounds.element(cluster.mul(2).add(1)).xyz,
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

  private getWorldPosition = Fn<
    [instance: Node<"uint">, local: Node<"vec3">],
    Node<"vec3">
  >(([instance, local]) => {
    const { instancedObjectMatrix, positionNode } = this;
    if (!positionNode) return this.transform(instance, local);
    const input = instancedObjectMatrix
      ? this.transform(instance, local)
      : local;
    const sourceInstance = this.getSourceInstance(instance);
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

  private projectBounds = Fn(() => {
    const row = this.readRows.element(instanceIndex).toVar();
    const lightMinimum = vec3(1e8).toVar();
    const lightMaximum = vec3(-1e8).toVar();
    if (this.positionNode) {
      const vertexCount = row.w.shiftRight(8).bitAnd(255);
      Loop({ start: 0, end: vertexCount, type: "uint" }, ({ i }) => {
        const vertexIndex = this.readData.element(row.y.add(i));
        const local = this.readVertices.element(vertexIndex).xyz;
        const world = this.getWorldPosition(row.x, local);
        const light = getLightPosition(world).toVar();
        lightMinimum.assign(lightMinimum.min(light));
        lightMaximum.assign(lightMaximum.max(light));
      });
    } else {
      const boundsIndex = row.z.mul(2);
      const minimum = this.readClusterBounds.element(boundsIndex).xyz;
      const maximum = this.readClusterBounds.element(boundsIndex.add(1)).xyz;
      const size = maximum.sub(minimum).toVar();
      Loop({ start: 0, end: 8, type: "uint" }, ({ i }) => {
        const side = vec3(
          i.bitAnd(1),
          i.shiftRight(1).bitAnd(1),
          i.shiftRight(2).bitAnd(1),
        );
        const local = size.mul(side).add(minimum);
        const world = this.transform(row.x, local);
        const light = getLightPosition(world).toVar();
        lightMinimum.assign(lightMinimum.min(light));
        lightMaximum.assign(lightMaximum.max(light));
      });
    }
    const boundsStart = instanceIndex.mul(2).toVar();
    const minimumBounds = this.writeProjectedBounds.element(boundsStart);
    const maximumBounds = this.writeProjectedBounds.element(boundsStart.add(1));
    minimumBounds.assign(vec4(lightMinimum, 0));
    maximumBounds.assign(vec4(lightMaximum, 0));
  });

  private bakeOpacity = Fn<
    [maskStart: Node<"uint">, opacity: Node, threshold: Node<"float">],
    void
  >(([maskStart, opacity, threshold]) => {
    const firstTexel = instanceIndex.mul(32);
    const word = uint(0).toVar();
    Loop({ start: 0, end: 32, type: "uint" }, ({ i: bit }) => {
      const texel = firstTexel.add(bit);
      const texelCenter = vec2(
        texel.mod(SHADOW_MASK_SIZE),
        texel.div(SHADOW_MASK_SIZE),
      ).add(0.5);
      const maskUv = texelCenter.div(SHADOW_MASK_SIZE);
      const maskContext = { forceUVContext: true, getUV: () => maskUv };
      const alpha = float(0).toVar();
      alpha.assign(context(opacity, maskContext));
      const isSolid = alpha.greaterThanEqual(threshold);
      const solidBit = isSolid.select(uint(1), uint(0)).shiftLeft(bit);
      word.assign(word.bitOr(solidBit));
    });
    this.writeData.element(maskStart.add(instanceIndex)).assign(word);
  });
}
