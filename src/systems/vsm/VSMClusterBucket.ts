import {
  Box3,
  BufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Vector3,
  type BufferGeometry,
  type Mesh,
} from "three";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { BatchedMesh, StorageBufferAttribute } from "three/webgpu";
import type { ComputeNode, Node, StorageBufferNode } from "three/webgpu";
import {
  atomicAdd,
  atomicStore,
  bool,
  float,
  Fn,
  If,
  instanceIndex,
  Loop,
  storage,
  uint,
  uniform,
  uvec2,
  uvec4,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { VSMRasterEntry } from "./VSMDepthPool";
import {
  VSM_LEVEL_COUNT,
  VSM_PAGES_PER_LEVEL,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageSize,
  getWindowCenter,
  isPageInWindow,
  VSM_PAGE_GRID_SIZE,
} from "./VSMMath";
import {
  VSM_JOB_COUNT,
  type VSMCaster,
  type VSMContext,
  type VSMJobSource,
  type VSMCasterVertex,
  type VSMLayerKind,
} from "./VSMContext";

export const VSM_CLUSTER_TRIANGLES = 64;
export const VSM_CLUSTER_VERTICES = VSM_CLUSTER_TRIANGLES * 3;
const VSM_CLUSTER_MAX_WORK_ITEMS = 262144;
const VSM_MASK_SIZE = 256;
const VSM_MASK_WORDS = (VSM_MASK_SIZE * VSM_MASK_SIZE) / 32;
const UV_STEPS = 4096;
const UV_LAST_STEP = UV_STEPS - 1;

type ClusterInstance = {
  mesh: Mesh;
  caster: VSMCaster;
  instanceId?: number;
  firstCluster: number;
  clusterCount: number;
  maskId: number;
};

type ClusterGeometry = {
  firstCluster: number;
  clusterCount: number;
};

type ClusterLayout = {
  dataOffset: number;
  vertexCount: number;
  triangleCount: number;
};

type MaskSource = {
  opacityNode: Node<"float">;
  alphaTest: number;
};

type ClusterContent = {
  instances: ClusterInstance[];
  vertices: number[];
  clusterData: number[];
  clusterBounds: number[];
  instanceClusters: number[];
  maskSources: MaskSource[];
};

const buildClusterMeshlets = (
  geometry: BufferGeometry,
  range: { start: number; count: number },
) => {
  const position = geometry.getAttribute("position");
  if (!(position instanceof BufferAttribute))
    throw new Error("Cluster positions can't be interleaved");
  const { array, itemSize } = position;
  if (!(array instanceof Float32Array))
    throw new Error("Cluster positions must be floats");
  const { index } = geometry;
  const triangleCount = Math.floor(range.count / 3);
  const indices = new Uint32Array(triangleCount * 3);
  for (let element = 0; element < indices.length; element++) {
    let vertexIndex = range.start + element;
    if (index) vertexIndex = index.getX(vertexIndex);
    indices[element] = vertexIndex;
  }
  return MeshoptClusterizer.buildMeshletsSpatial(
    indices,
    array,
    itemSize,
    VSM_CLUSTER_VERTICES,
    VSM_CLUSTER_TRIANGLES,
    VSM_CLUSTER_TRIANGLES,
  );
};

const hasSameMaskSources = (current: MaskSource[], next: MaskSource[]) => {
  if (current.length !== next.length) return false;
  for (let index = 0; index < current.length; index++) {
    const isSameOpacity =
      current[index].opacityNode === next[index].opacityNode;
    const isSameAlphaTest = current[index].alphaTest === next[index].alphaTest;
    if (!isSameOpacity || !isSameAlphaTest) return false;
  }
  return true;
};

const appendGeometryVertices = (
  geometry: BufferGeometry,
  vertices: number[],
) => {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  const vertexBase = vertices.length / 4;
  for (let vertex = 0; vertex < position.count; vertex++) {
    let packedUv = 0;
    if (uv) {
      const u = MathUtils.clamp(uv.getX(vertex), 0, 1);
      const v = MathUtils.clamp(uv.getY(vertex), 0, 1);
      const packedU = Math.round(u * UV_LAST_STEP);
      const packedV = Math.round(v * UV_LAST_STEP);
      packedUv = packedU + packedV * UV_STEPS;
    }
    const x = position.getX(vertex);
    const y = position.getY(vertex);
    const z = position.getZ(vertex);
    vertices.push(x, y, z, packedUv);
  }
  return vertexBase;
};

const appendGeometryClusters = (
  geometry: BufferGeometry,
  range: { start: number; count: number },
  vertexBase: number,
  content: ClusterContent,
  clusterLayouts: ClusterLayout[],
): ClusterGeometry => {
  const { clusterData, clusterBounds } = content;
  const position = geometry.getAttribute("position");
  const firstCluster = clusterLayouts.length;
  const meshlets = buildClusterMeshlets(geometry, range);
  const minimum = new Vector3();
  const maximum = new Vector3();
  const vertex = new Vector3();
  for (let cluster = 0; cluster < meshlets.meshletCount; cluster++) {
    const { vertices, triangles } = MeshoptClusterizer.extractMeshlet(
      meshlets,
      cluster,
    );
    const dataOffset = clusterData.length;
    minimum.setScalar(Infinity);
    maximum.setScalar(-Infinity);
    for (const vertexIndex of vertices) {
      clusterData.push(vertexBase + vertexIndex);
      vertex.fromBufferAttribute(position, vertexIndex);
      minimum.min(vertex);
      maximum.max(vertex);
    }
    for (let corner = 0; corner < triangles.length; corner += 3) {
      const first = triangles[corner];
      const second = triangles[corner + 1] << 8;
      const third = triangles[corner + 2] << 16;
      clusterData.push(first | second | third);
    }
    clusterLayouts.push({
      dataOffset,
      vertexCount: vertices.length,
      triangleCount: triangles.length / 3,
    });
    clusterBounds.push(
      minimum.x,
      minimum.y,
      minimum.z,
      0,
      maximum.x,
      maximum.y,
      maximum.z,
      0,
    );
  }
  return { firstCluster, clusterCount: meshlets.meshletCount };
};

const getInstanceIds = (caster: VSMCaster) => {
  const { mesh } = caster;
  const instanceIds: (number | undefined)[] = [];
  if (mesh instanceof BatchedMesh) {
    for (let id = 0; id < mesh.instanceCount; id++)
      if (mesh.getVisibleAt(id)) instanceIds.push(id);
    return instanceIds;
  }
  if (mesh instanceof InstancedMesh) {
    for (let id = 0; id < mesh.count; id++) instanceIds.push(id);
    return instanceIds;
  }
  instanceIds.push(undefined);
  return instanceIds;
};

const getCapacity = (length: number) =>
  2 ** Math.ceil(Math.log2(Math.max(length, 1)));

const createVec4Node = (attribute: StorageBufferAttribute, count: number) =>
  storage(attribute, "vec4", count);
const createUintNode = (attribute: StorageBufferAttribute) =>
  storage(attribute, "uint", attribute.count);
const createUvec4Node = (attribute: StorageBufferAttribute, count: number) =>
  storage(attribute, "uvec4", count);
const createWorkItemsNode = (attribute: StorageBufferAttribute) =>
  storage(attribute, "uvec2", VSM_CLUSTER_MAX_WORK_ITEMS);
const createWorkCounterNode = (attribute: StorageBufferAttribute) =>
  storage(attribute, "uint", 1).toAtomic();

type Vec4Node = ReturnType<typeof createVec4Node>;
type Uvec4Node = ReturnType<typeof createUvec4Node>;
type WorkItemsNode = ReturnType<typeof createWorkItemsNode>;
type WorkCounterNode = ReturnType<typeof createWorkCounterNode>;
type UintNode = ReturnType<typeof createUintNode>;

const transformPosition = (
  matrices: StorageBufferNode<"vec4">,
  instance: Node<"uint">,
  position: Node<"vec3">,
) => {
  const matrixOffset = instance.mul(4);
  const columnX = matrices.element(matrixOffset);
  const columnY = matrices.element(matrixOffset.add(1));
  const columnZ = matrices.element(matrixOffset.add(2));
  const translation = matrices.element(matrixOffset.add(3));
  const world = columnX
    .mul(position.x)
    .add(columnY.mul(position.y))
    .add(columnZ.mul(position.z))
    .add(translation);
  return world.xyz;
};

const getDeformedWorldPosition = (
  vertex: VSMCasterVertex,
  meshWorldMatrix: Node<"mat4">,
  instance: Node<"uint">,
  vertexIndex: Node<"uint">,
) => {
  const instanceOffset = instance.mul(vertex.vertexCount);
  const positionIndex = instanceOffset.add(vertexIndex);
  const meshPosition = vertex.positions.element(positionIndex).xyz;
  return meshWorldMatrix.mul(vec4(meshPosition, 1)).xyz;
};

const getClusterVertexCount = (counts: Node<"uint">) =>
  counts.shiftRight(8).bitAnd(255);

const computeClusterLightBounds = Fn<
  [
    instanceClusters: Uvec4Node,
    clusterBounds: Vec4Node,
    clusterData: UintNode,
    matrices: Vec4Node,
    lightBounds: Vec4Node,
    lightBasis: VSMContext["lightBasis"],
    vertex: VSMCasterVertex | undefined,
    meshWorldMatrix: Node<"mat4"> | undefined,
  ],
  void
>(
  ([
    instanceClusters,
    clusterBounds,
    clusterData,
    matrices,
    lightBounds,
    lightBasis,
    vertex,
    meshWorldMatrix,
  ]) => {
    const instanceCluster = instanceClusters.element(instanceIndex).toVar();
    const bounds = vec4(1e8, 1e8, -1e8, -1e8).toVar();
    if (vertex && meshWorldMatrix) {
      const vertexCount = getClusterVertexCount(instanceCluster.w);
      Loop({ start: 0, end: vertexCount, type: "uint" }, ({ i: offset }) => {
        const dataIndex = instanceCluster.y.add(offset);
        const vertexIndex = clusterData.element(dataIndex);
        const world = getDeformedWorldPosition(
          vertex,
          meshWorldMatrix,
          instanceCluster.x,
          vertexIndex,
        );
        const light = getLightPosition(world, lightBasis);
        bounds.assign(vec4(bounds.xy.min(light), bounds.zw.max(light)));
      });
      lightBounds.element(instanceIndex).assign(bounds);
      return;
    }
    const boundsIndex = instanceCluster.z.mul(2);
    const minimum = clusterBounds.element(boundsIndex).xyz.toVar();
    const maximum = clusterBounds.element(boundsIndex.add(1)).xyz.toVar();
    const size = maximum.sub(minimum).toVar();
    Loop({ start: 0, end: 8, type: "uint" }, ({ i: corner }) => {
      const cornerSide = vec3(
        corner.bitAnd(1),
        corner.shiftRight(1).bitAnd(1),
        corner.shiftRight(2).bitAnd(1),
      );
      const local = size.mul(cornerSide).add(minimum).toVar();
      const world = transformPosition(matrices, instanceCluster.x, local);
      const light = getLightPosition(world, lightBasis);
      bounds.assign(vec4(bounds.xy.min(light), bounds.zw.max(light)));
    });
    lightBounds.element(instanceIndex).assign(bounds);
  },
);

const bakeOpacityMask = Fn<
  [
    masks: UintNode,
    maskBase: Node<"uint">,
    opacityNode: Node<"float">,
    alphaTest: Node<"float">,
  ],
  void
>(([masks, maskBase, opacityNode, alphaTest]) => {
  const firstTexel = instanceIndex.mul(32).toVar();
  const word = uint(0).toVar();
  Loop({ start: 0, end: 32, type: "uint" }, ({ i: bit }) => {
    const texel = firstTexel.add(bit);
    const texelCoordinate = vec2(
      texel.mod(VSM_MASK_SIZE),
      texel.div(VSM_MASK_SIZE),
    );
    const texelUv = texelCoordinate.add(0.5).div(VSM_MASK_SIZE);
    const opacity = opacityNode.context({
      forceUVContext: true,
      getUV: () => texelUv,
    });
    const isSolid = opacity.greaterThanEqual(alphaTest);
    const solidBit = isSolid.select(uint(1), uint(0)).shiftLeft(bit);
    word.assign(word.bitOr(solidBit));
  });
  masks.element(maskBase.add(instanceIndex)).assign(word);
});

const resetWorkCount = Fn<[workCounter: WorkCounterNode], void>(
  ([workCounter]) => {
    atomicStore(workCounter.element(0), 0);
  },
);

const collectClusterWork = Fn<
  [
    lightBounds: Vec4Node,
    pageJobs: Uvec4Node,
    jobCount: Node<"uint">,
    jobOffset: Node<"uint">,
    workCounter: WorkCounterNode,
    workItems: WorkItemsNode,
  ],
  void
>(([lightBounds, pageJobs, jobCount, jobOffset, workCounter, workItems]) => {
  const bounds = lightBounds.element(instanceIndex).toVar();
  const jobTotal = jobCount.toVar();
  Loop({ start: 0, end: jobTotal, type: "uint" }, ({ i: jobLoopIndex }) => {
    const jobIndex = jobLoopIndex.toVar();
    const job = pageJobs.element(jobIndex.add(jobOffset));
    const pageSize = getPageSize(job.x.div(VSM_PAGES_PER_LEVEL));
    const firstPage = getPageCoordinate(bounds.xy.div(pageSize));
    const lastPage = getPageCoordinate(bounds.zw.div(pageSize));
    const isPastFirstPage = job.z
      .greaterThanEqual(firstPage.x)
      .and(job.w.greaterThanEqual(firstPage.y));
    const isBeforeLastPage = job.z
      .lessThanEqual(lastPage.x)
      .and(job.w.lessThanEqual(lastPage.y));
    const hasPageOverlap = isPastFirstPage.and(isBeforeLastPage);
    If(hasPageOverlap, () => {
      const itemIndex = atomicAdd(workCounter.element(0), 1);
      If(itemIndex.lessThan(VSM_CLUSTER_MAX_WORK_ITEMS), () => {
        workItems.element(itemIndex).assign(uvec2(jobIndex, instanceIndex));
      });
    });
  });
});

const markClusterPages = Fn<
  [
    lightBounds: Vec4Node,
    pageTable: Uvec4Node,
    frame: Node<"uint">,
    cameraPosition: Node<"vec3">,
    lightBasis: VSMContext["lightBasis"],
  ],
  void
>(([lightBounds, pageTable, frame, cameraPosition, lightBasis]) => {
  const bounds = lightBounds.element(instanceIndex).toVar();
  Loop(
    { start: 0, end: VSM_LEVEL_COUNT, type: "uint" },
    ({ i: levelIndex }) => {
      const level = levelIndex.toVar();
      const pageSize = getPageSize(level);
      const firstPage = getPageCoordinate(bounds.xy.div(pageSize)).toVar();
      const lastPage = getPageCoordinate(bounds.zw.div(pageSize)).toVar();
      const windowCenter = getWindowCenter(
        cameraPosition,
        lightBasis,
        level,
      ).toVar();
      const pageWidth = lastPage.x.sub(firstPage.x).add(1).toVar();
      const pageHeight = lastPage.y.sub(firstPage.y).add(1).toVar();
      const isWindowSized = pageWidth
        .lessThanEqual(VSM_PAGE_GRID_SIZE)
        .and(pageHeight.lessThanEqual(VSM_PAGE_GRID_SIZE));
      const pageCount = isWindowSized.select(
        pageWidth.mul(pageHeight),
        uint(0),
      );
      Loop(
        { start: 0, end: pageCount, type: "uint" },
        ({ i: pageLoopIndex }) => {
          const pageIndex = pageLoopIndex.toVar();
          const pageCoordinate = firstPage.add(
            uvec2(pageIndex.mod(pageWidth), pageIndex.div(pageWidth)),
          );
          const pageKey = getPageKey(level, pageCoordinate);
          const pageTableEntry = pageTable.element(pageKey);
          const {
            x: staticSlotPlusOne,
            z: dynamicSlot,
            w: activeFrame,
          } = pageTableEntry;
          const isInWindow = isPageInWindow(pageCoordinate, windowCenter);
          const isActivePage = activeFrame.equal(frame);
          If(isInWindow.and(isActivePage), () => {
            pageTableEntry.assign(
              uvec4(staticSlotPlusOne, frame, dynamicSlot, activeFrame),
            );
          });
        },
      );
    },
  );
});

export class VSMClusterBucket {
  readonly matricesAttribute: StorageBufferAttribute;
  readonly workCountAttribute = new StorageBufferAttribute(
    new Uint32Array(1),
    1,
  );
  readonly workItemsAttribute = new StorageBufferAttribute(
    new Uint32Array(VSM_CLUSTER_MAX_WORK_ITEMS * 2),
    2,
  );
  readonly bounds = new Box3();
  readonly hasMasks: boolean;
  private jobs: VSMJobSource;
  private instances: ClusterInstance[] = [];
  private maskSources: MaskSource[];
  private maskWordCount: number;
  // xyz -> rest position in mesh space
  // w -> uv packed as u + v * UV_STEPS
  private vertexValues: Float32Array;
  // opacity masks, then per cluster its vertex indices and its triangles,
  // each triangle as three local vertex indices packed into bytes
  private clusterDataValues: Uint32Array;
  private matrixValues: Float32Array;
  // x -> instance
  // y -> first cluster data index
  // z -> geometry cluster, the bounds index
  // w -> triangle count | vertex count << 8 | mask id << 16
  private instanceClusterValues: Uint32Array;
  private clusterBoundValues: Float32Array;
  private verticesAttribute: StorageBufferAttribute;
  private clusterDataAttribute: StorageBufferAttribute;
  private instanceClustersAttribute: StorageBufferAttribute;
  private clusterBoundsAttribute: StorageBufferAttribute;
  private hasDirtyBounds = true;
  private boundsNode;
  private resetNode;
  private buildNode;
  private markNode?: ComputeNode;
  private rasterJobs;
  private rasterWorkCount;
  private rasterWorkItems;
  private rasterInstanceClusters;
  private rasterVertices;
  private rasterClusterData;
  private rasterMatrices;
  private bakeNodes: ComputeNode[] = [];
  private hasPendingBake = true;
  private instanceMatrix = new Matrix4();
  private worldMatrix = new Matrix4();
  private instanceBounds = new Box3();
  private readonly vertex?: VSMCasterVertex;
  private readonly meshWorldMatrix?: Node<"mat4">;
  private readonly deformedDepthBias = uniform(0);

  constructor(
    context: VSMContext,
    jobs: VSMJobSource,
    casters: VSMCaster[],
    kind: VSMLayerKind,
  ) {
    const { lightBasis } = context;
    const { mesh, vertex } = casters[0];
    this.vertex = vertex;
    if (vertex) this.meshWorldMatrix = uniform(mesh.matrixWorld);
    this.jobs = jobs;
    const content = this.collectContent(casters);
    this.maskSources = content.maskSources;
    this.hasMasks = content.maskSources.length > 0;
    this.maskWordCount = content.maskSources.length * VSM_MASK_WORDS;
    const instanceClusterCapacity = getCapacity(
      content.instanceClusters.length / 4,
    );
    const clusterDataLength = this.maskWordCount + content.clusterData.length;
    this.vertexValues = new Float32Array(getCapacity(content.vertices.length));
    this.clusterDataValues = new Uint32Array(getCapacity(clusterDataLength));
    this.matrixValues = new Float32Array(
      getCapacity(content.instances.length) * 16,
    );
    this.instanceClusterValues = new Uint32Array(instanceClusterCapacity * 4);
    this.clusterBoundValues = new Float32Array(
      getCapacity(content.clusterBounds.length),
    );
    this.verticesAttribute = new StorageBufferAttribute(this.vertexValues, 4);
    this.clusterDataAttribute = new StorageBufferAttribute(
      this.clusterDataValues,
      1,
    );
    this.instanceClustersAttribute = new StorageBufferAttribute(
      this.instanceClusterValues,
      4,
    );
    this.matricesAttribute = new StorageBufferAttribute(this.matrixValues, 4);
    this.clusterBoundsAttribute = new StorageBufferAttribute(
      this.clusterBoundValues,
      4,
    );
    this.verticesAttribute.name = `VSM ${kind} cluster vertices`;
    this.clusterDataAttribute.name = `VSM ${kind} cluster data`;
    this.instanceClustersAttribute.name = `VSM ${kind} cluster table`;
    this.matricesAttribute.name = `VSM ${kind} caster matrices`;
    this.clusterBoundsAttribute.name = `VSM ${kind} cluster bounds`;
    this.workCountAttribute.name = `VSM ${kind} cluster work count`;
    this.workItemsAttribute.name = `VSM ${kind} cluster work`;
    this.rasterJobs = storage(
      context.pageJobs,
      "uvec4",
      VSM_JOB_COUNT,
    ).toReadOnly();
    this.rasterWorkCount = storage(
      this.workCountAttribute,
      "uint",
      1,
    ).toReadOnly();
    this.rasterWorkItems = storage(
      this.workItemsAttribute,
      "uvec2",
      VSM_CLUSTER_MAX_WORK_ITEMS,
    ).toReadOnly();
    this.rasterInstanceClusters = storage(
      this.instanceClustersAttribute,
      "uvec4",
      this.instanceClustersAttribute.count,
    ).toReadOnly();
    this.rasterVertices = storage(
      this.verticesAttribute,
      "vec4",
      this.verticesAttribute.count,
    ).toReadOnly();
    this.rasterClusterData = createUintNode(
      this.clusterDataAttribute,
    ).toReadOnly();
    this.rasterMatrices = storage(
      this.matricesAttribute,
      "vec4",
      this.matricesAttribute.count,
    ).toReadOnly();
    const masks = createUintNode(this.clusterDataAttribute);
    for (let index = 0; index < content.maskSources.length; index++) {
      const { opacityNode, alphaTest } = content.maskSources[index];
      const bakeNode = bakeOpacityMask(
        masks,
        uint(index * VSM_MASK_WORDS),
        opacityNode,
        float(alphaTest),
      ).compute(VSM_MASK_WORDS, [64]);
      bakeNode.name = "VSM opacity mask";
      this.bakeNodes.push(bakeNode);
    }
    const lightBoundsAttribute = new StorageBufferAttribute(
      new Float32Array(instanceClusterCapacity * 4),
      4,
    );
    lightBoundsAttribute.name = `VSM ${kind} cluster light bounds`;
    const lightBounds = createVec4Node(
      lightBoundsAttribute,
      instanceClusterCapacity,
    );
    const workCounter = createWorkCounterNode(this.workCountAttribute);
    const jobCounts = storage(
      jobs.countAttribute,
      "uint",
      jobs.countLength,
    ).toReadOnly();

    this.boundsNode = computeClusterLightBounds(
      createUvec4Node(this.instanceClustersAttribute, instanceClusterCapacity),
      createVec4Node(
        this.clusterBoundsAttribute,
        this.clusterBoundsAttribute.count,
      ),
      createUintNode(this.clusterDataAttribute).toReadOnly(),
      createVec4Node(this.matricesAttribute, this.matricesAttribute.count),
      lightBounds,
      lightBasis,
      this.vertex,
      this.meshWorldMatrix,
    ).compute(1, [64]);
    this.resetNode = resetWorkCount(workCounter).compute(1, [1]);
    this.buildNode = collectClusterWork(
      lightBounds,
      createUvec4Node(context.pageJobs, VSM_JOB_COUNT),
      jobCounts.element(jobs.countIndex),
      uint(jobs.offset),
      workCounter,
      createWorkItemsNode(this.workItemsAttribute),
    ).compute(1, [64]);

    this.boundsNode.name = "VSM cluster bounds";
    this.resetNode.name = "VSM cluster work reset";
    this.buildNode.name = "VSM cluster work";
    if (kind === "dynamic") {
      this.markNode = markClusterPages(
        lightBounds,
        context.pageTableNode,
        context.frame,
        context.cameraPosition,
        lightBasis,
      ).compute(1, [64]);
      this.markNode.name = "VSM cluster pages";
    }
    this.writeContent(content);
  }

  getEntryCount() {
    const workCount = this.rasterWorkCount.element(0);
    const isWithinCapacity = workCount.lessThan(VSM_CLUSTER_MAX_WORK_ITEMS);
    return isWithinCapacity.select(workCount, uint(VSM_CLUSTER_MAX_WORK_ITEMS));
  }

  getEntry(index: Node<"uint">): VSMRasterEntry {
    const workItem = this.rasterWorkItems.element(index).toVar();
    const jobIndex = workItem.x.add(this.jobs.offset);
    const job = this.rasterJobs.element(jobIndex).toVar();
    const instanceCluster = this.rasterInstanceClusters
      .element(workItem.y)
      .toVar();
    const counts = instanceCluster.w;
    return {
      slot: job.y,
      level: job.x.div(VSM_PAGES_PER_LEVEL),
      pageCoordinate: job.zw,
      instance: instanceCluster.x,
      dataOffset: instanceCluster.y,
      vertexCount: getClusterVertexCount(counts),
      triangleCount: counts.bitAnd(255),
      maskId: counts.shiftRight(16),
    };
  }

  getClusterVertex(entry: VSMRasterEntry, clusterVertex: Node<"uint">) {
    const dataIndex = entry.dataOffset.add(clusterVertex);
    return this.rasterClusterData.element(dataIndex);
  }

  getTriangle(entry: VSMRasterEntry, triangle: Node<"uint">) {
    const firstTriangle = entry.dataOffset.add(entry.vertexCount);
    return this.rasterClusterData.element(firstTriangle.add(triangle));
  }

  getVertex(entry: VSMRasterEntry, vertexIndex: Node<"uint">) {
    const { vertex, meshWorldMatrix } = this;
    if (vertex && meshWorldMatrix) {
      const world = getDeformedWorldPosition(
        vertex,
        meshWorldMatrix,
        entry.instance,
        vertexIndex,
      );
      return vec4(world, this.deformedDepthBias);
    }
    const local = this.rasterVertices.element(vertexIndex).xyz.toVar();
    const translationIndex = entry.instance.mul(4).add(3);
    const depthBias = this.rasterMatrices.element(translationIndex).w;
    const world = transformPosition(this.rasterMatrices, entry.instance, local);
    return vec4(world, depthBias);
  }

  getUv(vertexIndex: Node<"uint">) {
    const packedUv = this.rasterVertices.element(vertexIndex).w;
    const v = packedUv.div(UV_STEPS).floor();
    const u = packedUv.sub(v.mul(UV_STEPS));
    return vec2(u, v).div(UV_LAST_STEP);
  }

  isMaskSolid(entry: VSMRasterEntry, uv: Node<"vec2">) {
    if (!this.hasMasks) return bool(true);
    const maskTexel = uv
      .clamp(0, 1)
      .mul(VSM_MASK_SIZE)
      .min(VSM_MASK_SIZE - 1);
    const texel = uvec2(maskTexel);
    const texelIndex = texel.y.mul(VSM_MASK_SIZE).add(texel.x).toVar();
    const maskBase = entry.maskId.sub(1).mul(VSM_MASK_WORDS);
    const wordIndex = maskBase.add(texelIndex.shiftRight(5));
    const word = this.rasterClusterData.element(wordIndex);
    return word.shiftRight(texelIndex.bitAnd(31)).bitAnd(1).notEqual(0);
  }

  setCasters(casters: VSMCaster[]) {
    const content = this.collectContent(casters);
    const hasSameMasks = hasSameMaskSources(
      this.maskSources,
      content.maskSources,
    );
    const clusterDataLength = this.maskWordCount + content.clusterData.length;
    const hasRoom =
      content.vertices.length <= this.vertexValues.length &&
      clusterDataLength <= this.clusterDataValues.length &&
      content.instances.length * 16 <= this.matrixValues.length &&
      content.instanceClusters.length <= this.instanceClusterValues.length &&
      content.clusterBounds.length <= this.clusterBoundValues.length;
    if (!hasSameMasks || !hasRoom) return false;
    this.writeContent(content);
    return true;
  }

  invalidateBounds() {
    this.hasDirtyBounds = true;
  }

  updateMatrices() {
    this.bounds.makeEmpty();
    if (this.vertex) {
      const [{ mesh, caster }] = this.instances;
      this.bounds.setFromObject(mesh);
      this.deformedDepthBias.value = caster.depthBias;
      this.hasDirtyBounds = true;
      return;
    }
    for (let index = 0; index < this.instances.length; index++) {
      const { mesh, caster, instanceId } = this.instances[index];
      mesh.updateWorldMatrix(true, false);
      this.worldMatrix.copy(mesh.matrixWorld);
      const isInstanced =
        mesh instanceof BatchedMesh || mesh instanceof InstancedMesh;
      if (isInstanced && instanceId !== undefined) {
        mesh.getMatrixAt(instanceId, this.instanceMatrix);
        this.worldMatrix.multiply(this.instanceMatrix);
      }
      this.matrixValues.set(this.worldMatrix.elements, index * 16);
      // the translation w is spare, only xyz is read back
      this.matrixValues[index * 16 + 15] = caster.depthBias;
      const geometry = mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingBox) continue;
      this.instanceBounds.copy(geometry.boundingBox);
      this.instanceBounds.applyMatrix4(this.worldMatrix);
      this.bounds.union(this.instanceBounds);
    }
    this.matricesAttribute.needsUpdate = true;
    this.hasDirtyBounds = true;
  }

  collectBoundsNodes(nodes: ComputeNode[]) {
    if (this.vertex) this.updateMatrices();
    if (this.hasDirtyBounds) nodes.push(this.boundsNode);
    this.hasDirtyBounds = false;
    if (this.markNode) nodes.push(this.markNode);
  }

  collectWorkNodes(nodes: ComputeNode[]) {
    if (this.hasPendingBake) nodes.push(...this.bakeNodes);
    this.hasPendingBake = false;
    nodes.push(this.resetNode, this.buildNode);
  }

  dispose() {
    this.boundsNode.dispose();
    this.resetNode.dispose();
    this.buildNode.dispose();
    if (this.markNode) this.markNode.dispose();
    for (const bakeNode of this.bakeNodes) bakeNode.dispose();
  }

  private writeContent(content: ClusterContent) {
    this.instances = content.instances;
    this.vertexValues.set(content.vertices);
    this.clusterDataValues.set(content.clusterData, this.maskWordCount);
    this.instanceClusterValues.set(content.instanceClusters);
    this.clusterBoundValues.set(content.clusterBounds);
    this.verticesAttribute.needsUpdate = true;
    this.clusterDataAttribute.needsUpdate = true;
    this.instanceClustersAttribute.needsUpdate = true;
    this.clusterBoundsAttribute.needsUpdate = true;
    // the upload replaces the gpu baked masks at the start of the data
    this.hasPendingBake = true;
    const instanceClusterCount = content.instanceClusters.length / 4;
    this.boundsNode.count = instanceClusterCount;
    this.buildNode.count = instanceClusterCount;
    if (this.markNode) this.markNode.count = instanceClusterCount;
    this.updateMatrices();
  }

  private collectContent(casters: VSMCaster[]): ClusterContent {
    const geometries = new Map<string, ClusterGeometry>();
    const vertexBases = new Map<string, number>();
    const clusterLayouts: ClusterLayout[] = [];
    const content: ClusterContent = {
      instances: [],
      vertices: [],
      clusterData: [],
      clusterBounds: [],
      instanceClusters: [],
      maskSources: [],
    };
    const range = { start: 0, count: 0 };
    for (const caster of casters) {
      const { mesh, fragment, alphaTest } = caster;
      let maskId = 0;
      if (fragment) {
        const { opacityNode } = fragment;
        content.maskSources.push({ opacityNode, alphaTest });
        maskId = content.maskSources.length;
      }
      for (const instanceId of getInstanceIds(caster)) {
        const isBatchInstance =
          mesh instanceof BatchedMesh && instanceId !== undefined;
        let geometryId = -1;
        if (isBatchInstance) geometryId = mesh.getGeometryIdAt(instanceId);
        const { geometry } = mesh;
        const key = `${geometry.uuid}:${geometryId}`;
        let clusters = geometries.get(key);
        if (!clusters) {
          if (mesh instanceof BatchedMesh) {
            const batchRange = mesh.getGeometryRangeAt(geometryId);
            if (!batchRange)
              throw new Error(`Missing batched geometry range: ${mesh.name}`);
            range.start = batchRange.start;
            range.count = batchRange.count;
          } else {
            const { index } = geometry;
            range.start = 0;
            range.count = geometry.getAttribute("position").count;
            if (index) range.count = index.count;
          }
          let vertexBase = vertexBases.get(geometry.uuid);
          if (vertexBase === undefined) {
            vertexBase = appendGeometryVertices(geometry, content.vertices);
            vertexBases.set(geometry.uuid, vertexBase);
          }
          clusters = appendGeometryClusters(
            geometry,
            range,
            vertexBase,
            content,
            clusterLayouts,
          );
          geometries.set(key, clusters);
        }
        content.instances.push({
          mesh,
          caster,
          instanceId,
          firstCluster: clusters.firstCluster,
          clusterCount: clusters.clusterCount,
          maskId,
        });
      }
    }
    const maskWordCount = content.maskSources.length * VSM_MASK_WORDS;
    for (let index = 0; index < content.instances.length; index++) {
      const { firstCluster, clusterCount, maskId } = content.instances[index];
      const clusterEnd = firstCluster + clusterCount;
      for (let cluster = firstCluster; cluster < clusterEnd; cluster++) {
        const { dataOffset, vertexCount, triangleCount } =
          clusterLayouts[cluster];
        const counts = triangleCount | (vertexCount << 8) | (maskId << 16);
        content.instanceClusters.push(
          index,
          maskWordCount + dataOffset,
          cluster,
          counts,
        );
      }
    }
    return content;
  }
}
