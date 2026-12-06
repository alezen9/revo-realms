import { Matrix4 } from "three";
import {
  BatchedMesh,
  InstancedMesh,
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
} from "three/webgpu";
import {
  bool,
  float,
  Fn,
  If,
  instanceIndex,
  Loop,
  positionGeometry,
  positionLocal,
  storage,
  uint,
  uniform,
  uvec2,
  uvec4,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  getLightPosition,
  type ShadowLightBasis,
} from "../pages/ShadowClipmap";
import type { ShadowJobSource, ShadowPages } from "../pages/ShadowPages";
import {
  binClusterPages,
  markClusterPages,
  type ClusterBinSource,
} from "../raster/clusterPageBinning";
import {
  SHADOW_WORK_CAPACITY,
  RasterWorkQueue,
} from "../raster/RasterWorkQueue";
import { SHADOW_PAGES_PER_LEVEL } from "../shadowConfig";
import { readCasterMatrix, type CasterEntry } from "./ShadowCasters";
import type { ShadowBucketContent } from "./bucketContent";
import {
  nextBufferCapacity,
  SHADOW_MASK_SIZE,
  SHADOW_MASK_WORDS,
  SHADOW_UV_STEPS,
} from "./shadowMeshlets";

export type ShadowRasterEntry = {
  slot: Node<"uint">;
  level: Node<"uint">;
  pageCoordinate: Node<"uvec2">;
  dataOffset: Node<"uint">;
  vertexCount: Node<"uint">;
  triangleCount: Node<"uint">;
  instance: Node<"uint">;
  maskId: Node<"uint">;
};

type BucketOptions = {
  lightBasis: ShadowLightBasis;
  cameraPosition: Node<"vec3">;
  pages: ShadowPages;
  jobs: ShadowJobSource;
  queue: RasterWorkQueue;
  label: string;
};

export class ShadowCasterBucket {
  readonly hasMasks;
  private readonly storageAttributes: StorageBufferAttribute[] = [];
  private vertices;
  private data;
  private clusterBounds;
  private rows;
  private matrices;
  private readVertices;
  private readData;
  private writeData;
  private readClusterBounds;
  private readRows;
  private projectedBounds;
  private writeProjectedBounds;
  private readProjectedBounds;
  private readMatrices;
  private readJobs;
  private readonly maskWords;
  private readonly rowCapacity;
  private readonly positionNode;
  private readonly hasKnownDisplacement;
  private readonly instancedObjectMatrix;
  private readonly displacement = uniform(0);
  private readonly clusterCount = uniform(0, "uint");
  private readonly instanceMatrix = new Matrix4();
  private readonly objectMatrix = new Matrix4();
  private readonly boundsNode;
  private readonly binSource: ClusterBinSource;
  private readonly markNode;
  private readonly binNodes: ComputeNode[] = [];
  private readonly bakeNodes: ComputeNode[] = [];
  private hasPendingBake = true;
  private hasDirtyBounds = true;
  private instances: ShadowBucketContent["instances"] = [];
  private readonly matrixVersions = new Map<CasterEntry, number>();

  constructor(
    private readonly options: BucketOptions,
    private readonly source: CasterEntry,
    private readonly masks: ShadowBucketContent["masks"],
    content: ShadowBucketContent,
  ) {
    const { label, jobs } = options;
    const { mesh, positionNode, getMaxPositionDisplacement } = source;
    this.positionNode = positionNode;
    this.hasKnownDisplacement = getMaxPositionDisplacement !== undefined;
    this.instancedObjectMatrix =
      positionNode && mesh instanceof InstancedMesh
        ? uniform(mesh.matrixWorld)
        : undefined;
    this.hasMasks = masks.length > 0;
    this.maskWords = masks.length * SHADOW_MASK_WORDS;
    this.rowCapacity = nextBufferCapacity(content.rows.length / 4);
    this.vertices = this.addAttribute(
      new Float32Array(
        nextBufferCapacity(Math.max(content.vertices.length, 4)),
      ),
      4,
      `${label} vertices`,
    );
    this.data = this.addAttribute(
      new Uint32Array(nextBufferCapacity(this.maskWords + content.data.length)),
      1,
      `${label} meshlet data`,
    );
    this.clusterBounds = this.addAttribute(
      new Float32Array(nextBufferCapacity(Math.max(content.bounds.length, 8))),
      4,
      `${label} rest bounds`,
    );
    this.rows = this.addAttribute(
      new Uint32Array(this.rowCapacity * 4),
      4,
      `${label} cluster table`,
    );
    this.matrices = this.addAttribute(
      new Float32Array(nextBufferCapacity(content.instances.length) * 16),
      4,
      `${label} matrices`,
    );
    this.readVertices = storage(
      this.vertices,
      "vec4",
      this.vertices.count,
    ).toReadOnly();
    this.readData = storage(this.data, "uint", this.data.count).toReadOnly();
    this.writeData = storage(this.data, "uint", this.data.count);
    this.readClusterBounds = storage(
      this.clusterBounds,
      "vec4",
      this.clusterBounds.count,
    ).toReadOnly();
    this.readRows = storage(this.rows, "uvec4", this.rows.count).toReadOnly();
    this.projectedBounds = this.addAttribute(
      new Float32Array(this.rowCapacity * 4),
      4,
      `${label} light bounds`,
    );
    this.readProjectedBounds = storage(
      this.projectedBounds,
      "vec4",
      this.rowCapacity,
    ).toReadOnly();
    this.writeProjectedBounds = storage(
      this.projectedBounds,
      "vec4",
      this.rowCapacity,
    );
    this.readMatrices = storage(
      this.matrices,
      "vec4",
      this.matrices.count,
    ).toReadOnly();
    this.readJobs = storage(jobs.attribute, "uvec4", jobs.length).toReadOnly();
    this.boundsNode = this.projectBounds().compute(1, [64]);
    this.boundsNode.name = `${label} bounds`;
    this.binSource = {
      ...options,
      clusterBounds: this.readProjectedBounds,
      pageJobs: this.readJobs,
      isDynamic: source.type === "dynamic",
    };
    this.markNode = markClusterPages(this.binSource).compute(1, [64]);
    this.markNode.name = `${label} touch`;

    for (let index = 0; index < masks.length; index++) {
      const { opacityNode, alphaTest } = masks[index];
      const node = this.bakeOpacity(
        uint(index * SHADOW_MASK_WORDS),
        opacityNode,
        float(alphaTest),
      ).compute(SHADOW_MASK_WORDS, [64]);
      node.name = "Shadow opacity mask";
      this.bakeNodes.push(node);
    }
    this.writeContent(content);
  }

  setContent(content: ShadowBucketContent) {
    if (this.masks.length !== content.masks.length) return false;
    for (let index = 0; index < this.masks.length; index++) {
      const current = this.masks[index];
      const next = content.masks[index];
      if (
        current.opacityNode !== next.opacityNode ||
        current.alphaTest !== next.alphaTest
      )
        return false;
    }
    if (
      content.vertices.length > this.vertices.array.length ||
      this.maskWords + content.data.length > this.data.array.length ||
      content.bounds.length > this.clusterBounds.array.length ||
      content.rows.length > this.rowCapacity * 4 ||
      content.instances.length * 16 > this.matrices.array.length
    )
      return false;
    this.writeContent(content);
    return true;
  }

  syncMatrices(hasSunChanged: boolean) {
    if (hasSunChanged) this.hasDirtyBounds = true;
    let hasChanged = false;
    for (let index = 0; index < this.instances.length; index++) {
      const { caster, id } = this.instances[index];
      if (this.matrixVersions.get(caster) === caster.matrixVersion) continue;
      const { mesh, worldMatrix, depthBias } = caster;
      this.objectMatrix.copy(worldMatrix);
      if (mesh instanceof InstancedMesh || mesh instanceof BatchedMesh) {
        readCasterMatrix(caster, id, this.instanceMatrix);
        if (this.instancedObjectMatrix)
          this.objectMatrix.copy(this.instanceMatrix);
        else this.objectMatrix.multiply(this.instanceMatrix);
      }
      this.matrices.array.set(this.objectMatrix.elements, index * 16);
      this.matrices.array[index * 16 + 3] = id;
      this.matrices.array[index * 16 + 15] = depthBias;
      hasChanged = true;
    }
    if (!hasChanged) return;
    this.matrices.addUpdateRange(0, this.instances.length * 16);
    this.matrices.needsUpdate = true;
    this.hasDirtyBounds = true;
    this.displacement.value = this.source.displacement ?? 0;
    for (const { caster } of this.instances)
      this.matrixVersions.set(caster, caster.matrixVersion);
  }

  collectBounds(nodes: ComputeNode[], mark: boolean) {
    if (!this.clusterCount.value) return;
    if (
      this.hasDirtyBounds ||
      (this.positionNode && !this.hasKnownDisplacement)
    )
      nodes.push(this.boundsNode);
    this.hasDirtyBounds = false;
    if (mark) nodes.push(this.markNode);
  }

  collectWork(nodes: ComputeNode[], reset: ComputeNode, raster: ComputeNode) {
    if (!this.clusterCount.value) return;
    if (this.hasPendingBake) nodes.push(...this.bakeNodes);
    this.hasPendingBake = false;
    for (const bins of this.binNodes) nodes.push(reset, bins, raster);
  }

  getRasterWorkCount() {
    return this.options.queue.workCount;
  }

  getRasterEntry = Fn<[index: Node<"uint">], Node<"uvec2">>(([index]) => {
    const { queue } = this.options;
    return uvec2(queue.getJob(index), queue.getCluster(index));
  });

  unpackEntry(pair: Node<"uvec2">): ShadowRasterEntry {
    const job = this.getJob(pair.x).toVar();
    const row = this.readRows.element(pair.y).toVar();
    return {
      slot: job.y,
      level: job.x.div(SHADOW_PAGES_PER_LEVEL),
      pageCoordinate: job.zw,
      dataOffset: row.y,
      vertexCount: row.w.shiftRight(8).bitAnd(255),
      triangleCount: row.w.bitAnd(255),
      instance: row.x,
      maskId: row.w.shiftRight(16),
    };
  }

  getVertexIndex(entry: ShadowRasterEntry, localIndex: Node<"uint">) {
    return this.readData.element(entry.dataOffset.add(localIndex));
  }

  getTriangle(entry: ShadowRasterEntry, triangleIndex: Node<"uint">) {
    const packed = this.readData
      .element(entry.dataOffset.add(entry.vertexCount).add(triangleIndex))
      .toVar();
    return {
      x: packed.bitAnd(255),
      y: packed.shiftRight(8).bitAnd(255),
      z: packed.shiftRight(16).bitAnd(255),
    };
  }

  getVertex = Fn<[entry: ShadowRasterEntry, index: Node<"uint">], Node<"vec4">>(
    ([entry, index]) => {
      const local = this.readVertices.element(index).xyz;
      const depthBias = this.readMatrices.element(
        entry.instance.mul(4).add(3),
      ).w;
      return vec4(this.getWorldPosition(entry.instance, local), depthBias);
    },
  );

  getUv = Fn<[index: Node<"uint">], Node<"vec2">>(([index]) => {
    const packed = this.readVertices.element(index).w;
    const v = packed.div(SHADOW_UV_STEPS).floor();
    return vec2(packed.sub(v.mul(SHADOW_UV_STEPS)), v).div(SHADOW_UV_STEPS - 1);
  });

  isMaskSolid = Fn<[entry: ShadowRasterEntry, uv: Node<"vec2">], Node<"bool">>(
    ([entry, uv]) => {
      if (!this.hasMasks) return bool(true);
      const texel = uvec2(
        uv
          .clamp(0, 1)
          .mul(SHADOW_MASK_SIZE)
          .min(SHADOW_MASK_SIZE - 1),
      );
      const index = texel.y.mul(SHADOW_MASK_SIZE).add(texel.x).toVar();
      const base = entry.maskId.sub(1).mul(SHADOW_MASK_WORDS);
      const word = this.readData.element(base.add(index.shiftRight(5)));
      return word.shiftRight(index.bitAnd(31)).bitAnd(1).notEqual(0);
    },
  );

  dispose() {
    this.boundsNode.dispose();
    this.markNode.dispose();
    for (const node of this.binNodes) node.dispose();
    for (const node of this.bakeNodes) node.dispose();
    for (const attribute of this.storageAttributes) attribute.dispose();
  }

  private addAttribute<T extends Float32Array | Uint32Array>(
    array: T,
    itemSize: number,
    name: string,
  ) {
    const attribute = new StorageBufferAttribute(array, itemSize);
    attribute.name = name;
    this.storageAttributes.push(attribute);
    return attribute;
  }

  private writeContent({
    vertices,
    data,
    bounds,
    rows,
    instances,
  }: ShadowBucketContent) {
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
    const count = rows.length / 4;
    this.clusterCount.value = count;
    this.boundsNode.count = count;
    this.markNode.count = count;
    const clustersPerBatch = Math.floor(
      SHADOW_WORK_CAPACITY / this.options.jobs.maxCount,
    );
    if (!clustersPerBatch)
      throw new Error("Shadow work capacity must cover one cluster");
    const batchCount = Math.ceil(count / clustersPerBatch);
    while (this.binNodes.length > batchCount) this.binNodes.pop()?.dispose();
    for (let batchIndex = 0; batchIndex < batchCount; batchIndex++) {
      const firstCluster = batchIndex * clustersPerBatch;
      const batchSize = Math.min(clustersPerBatch, count - firstCluster);
      const existing = this.binNodes[batchIndex];
      if (existing) {
        existing.count = batchSize;
      } else {
        const node = binClusterPages(
          this.binSource,
          uint(firstCluster),
        ).compute(batchSize, [64]);
        node.name = `${this.options.label} bins`;
        this.binNodes.push(node);
      }
    }
    this.hasDirtyBounds = true;
    this.syncMatrices(false);
  }

  private transform = Fn<
    [instance: Node<"uint">, local: Node<"vec3">],
    Node<"vec3">
  >(([instance, local]) => {
    const start = instance.mul(4);
    return this.readMatrices
      .element(start)
      .xyz.mul(local.x)
      .add(this.readMatrices.element(start.add(1)).xyz.mul(local.y))
      .add(this.readMatrices.element(start.add(2)).xyz.mul(local.z))
      .add(this.readMatrices.element(start.add(3)).xyz);
  });

  private getWorldPosition = Fn<
    [instance: Node<"uint">, local: Node<"vec3">],
    Node<"vec3">
  >(([instance, local]) => {
    const { instancedObjectMatrix, positionNode } = this;
    if (!positionNode) return this.transform(instance, local);
    const input = instancedObjectMatrix
      ? this.transform(instance, local)
      : local;
    const sourceInstance = uint(this.readMatrices.element(instance.mul(4)).w);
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
    const { lightBasis } = this.options;
    const row = this.readRows.element(instanceIndex).toVar();
    const bounds = vec4(1e8, 1e8, -1e8, -1e8).toVar();
    if (this.positionNode && !this.hasKnownDisplacement) {
      const count = row.w.shiftRight(8).bitAnd(255);
      Loop({ start: 0, end: count, type: "uint" }, ({ i }) => {
        const index = this.readData.element(row.y.add(i));
        const world = this.getWorldPosition(
          row.x,
          this.readVertices.element(index).xyz,
        );
        const light = getLightPosition(world, lightBasis);
        bounds.assign(vec4(bounds.xy.min(light), bounds.zw.max(light)));
      });
    } else {
      const restIndex = row.z.mul(2);
      const minimum = this.readClusterBounds.element(restIndex).xyz;
      const maximum = this.readClusterBounds.element(restIndex.add(1)).xyz;
      const size = maximum.sub(minimum).toVar();
      const margin = this.getDisplacementMargin(row.x).toVar();
      Loop({ start: 0, end: 8, type: "uint" }, ({ i }) => {
        const side = vec3(
          i.bitAnd(1),
          i.shiftRight(1).bitAnd(1),
          i.shiftRight(2).bitAnd(1),
        );
        const local = size.mul(side).add(minimum).toVar();
        let world = this.transform(row.x, local);
        if (this.instancedObjectMatrix)
          world = this.instancedObjectMatrix.mul(vec4(world, 1)).xyz;
        const light = getLightPosition(world, lightBasis);
        bounds.assign(
          vec4(
            bounds.xy.min(light.sub(margin)),
            bounds.zw.max(light.add(margin)),
          ),
        );
      });
    }
    this.writeProjectedBounds.element(instanceIndex).assign(bounds);
  });

  private getDisplacementMargin = Fn<[instance: Node<"uint">], Node<"vec2">>(
    ([instance]) => {
      if (!this.hasKnownDisplacement) return vec2(0);
      const { lightBasis } = this.options;
      const start = instance.mul(4);
      const x = this.instancedObjectMatrix
        ? this.instancedObjectMatrix.mul(vec4(1, 0, 0, 0)).xyz
        : this.readMatrices.element(start).xyz;
      const y = this.instancedObjectMatrix
        ? this.instancedObjectMatrix.mul(vec4(0, 1, 0, 0)).xyz
        : this.readMatrices.element(start.add(1)).xyz;
      const z = this.instancedObjectMatrix
        ? this.instancedObjectMatrix.mul(vec4(0, 0, 1, 0)).xyz
        : this.readMatrices.element(start.add(2)).xyz;
      const extentX = vec3(
        x.dot(lightBasis.x),
        y.dot(lightBasis.x),
        z.dot(lightBasis.x),
      ).length();
      const extentY = vec3(
        x.dot(lightBasis.y),
        y.dot(lightBasis.y),
        z.dot(lightBasis.y),
      ).length();
      return vec2(extentX, extentY).mul(this.displacement);
    },
  );

  private getJob(index: Node<"uint">) {
    return this.readJobs.element(index.add(this.options.jobs.offset));
  }

  private bakeOpacity = Fn<
    [base: Node<"uint">, opacity: Node<"float">, threshold: Node<"float">],
    void
  >(([base, opacity, threshold]) => {
    const firstTexel = instanceIndex.mul(32);
    const word = uint(0).toVar();
    Loop({ start: 0, end: 32, type: "uint" }, ({ i: bit }) => {
      const texel = firstTexel.add(bit);
      const coordinate = vec2(
        texel.mod(SHADOW_MASK_SIZE),
        texel.div(SHADOW_MASK_SIZE),
      )
        .add(0.5)
        .div(SHADOW_MASK_SIZE);
      const alpha = opacity.context({
        forceUVContext: true,
        getUV: () => coordinate,
      });
      const solid = alpha.greaterThanEqual(threshold).select(uint(1), uint(0));
      word.assign(word.bitOr(solid.shiftLeft(bit)));
    });
    this.writeData.element(base.add(instanceIndex)).assign(word);
  });
}
