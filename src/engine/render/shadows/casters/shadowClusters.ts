import { Box3, MathUtils, Vector3, type BufferGeometry } from "three";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import type { Node } from "three/webgpu";
import type { CasterEntry } from "./ShadowCasters";

export const SHADOW_CLUSTER_TRIANGLES = 64;
export const SHADOW_CLUSTER_VERTICES = SHADOW_CLUSTER_TRIANGLES * 3;
export const SHADOW_MASK_SIZE = 1024;
export const SHADOW_MASK_WORDS = SHADOW_MASK_SIZE ** 2 / 32;
export const SHADOW_UV_STEPS = 4096;

export type ShadowGeometry = {
  vertices: Float32Array;
  clusterData: Uint32Array;
  clusters: { offset: number; vertexCount: number; triangleCount: number }[];
  clusterBounds: Float32Array;
  bounds: Box3;
};

const geometries = new WeakMap<BufferGeometry, ShadowGeometry>();

export const getShadowGeometry = (geometry: BufferGeometry) => {
  const cached = geometries.get(geometry);
  if (cached) return cached;
  const shadowGeometry = buildGeometry(geometry);
  geometries.set(geometry, shadowGeometry);
  return shadowGeometry;
};

type GroupInstance = { caster: CasterEntry; id: number };

export type ShadowMask = { opacityNode: Node; alphaTest: number };

type GeometryLayout = {
  firstCluster: number;
  vertexOffset: number;
  dataOffset: number;
};

type PackedCaster = {
  caster: CasterEntry;
  layout: GeometryLayout;
  maskId: number;
};

export type ShadowGroupContent = {
  casters: CasterEntry[];
  instances: GroupInstance[];
  masks: ShadowMask[];
  vertices: Float32Array;
  data: Uint32Array;
  bounds: Float32Array;
  rows: Uint32Array;
};

export const packGroupContent = (
  casters: CasterEntry[],
): ShadowGroupContent => {
  const layouts = new Map<ShadowGeometry, GeometryLayout>();
  const masks: ShadowMask[] = [];
  const packedCasters: PackedCaster[] = [];
  let vertexWords = 0;
  let dataWords = 0;
  let clusterCount = 0;
  let rowCount = 0;
  for (const caster of casters) {
    const { geometry } = caster;
    let layout = layouts.get(geometry);
    if (!layout) {
      layout = {
        firstCluster: clusterCount,
        vertexOffset: vertexWords / 4,
        dataOffset: dataWords,
      };
      layouts.set(geometry, layout);
      vertexWords += geometry.vertices.length;
      dataWords += geometry.clusterData.length;
      clusterCount += geometry.clusters.length;
    }
    const maskId = getMaskId(masks, caster);
    packedCasters.push({ caster, layout, maskId });
    rowCount += geometry.clusters.length * caster.instanceCount;
  }

  const vertices = new Float32Array(vertexWords);
  const data = new Uint32Array(dataWords);
  const bounds = new Float32Array(clusterCount * 8);
  for (const [geometry, layout] of layouts) {
    const { firstCluster, vertexOffset, dataOffset } = layout;
    vertices.set(geometry.vertices, vertexOffset * 4);
    bounds.set(geometry.clusterBounds, firstCluster * 8);
    data.set(geometry.clusterData, dataOffset);
    for (const { offset, vertexCount } of geometry.clusters) {
      const start = dataOffset + offset;
      const indices = data.subarray(start, start + vertexCount);
      indices.set(indices.map((index) => index + vertexOffset));
    }
  }

  const instances: GroupInstance[] = [];
  const rows = new Uint32Array(rowCount * 4);
  const maskWords = masks.length * SHADOW_MASK_WORDS;
  let rowOffset = 0;
  for (const { caster, layout, maskId } of packedCasters) {
    const { clusters } = caster.geometry;
    const firstInstance = instances.length;
    for (let id = 0; id < caster.instanceCount; id++)
      instances.push({ caster, id });
    const casterRowCount = caster.instanceCount * clusters.length;
    for (let row = 0; row < casterRowCount; row++) {
      const cluster = row % clusters.length;
      const { offset, vertexCount, triangleCount } = clusters[cluster];
      rows[rowOffset++] = firstInstance + Math.floor(row / clusters.length);
      rows[rowOffset++] = maskWords + layout.dataOffset + offset;
      rows[rowOffset++] = layout.firstCluster + cluster;
      rows[rowOffset++] = triangleCount | (vertexCount << 8) | (maskId << 16);
    }
  }
  return { casters, instances, masks, vertices, data, bounds, rows };
};

export const nextBufferCapacity = (length: number) =>
  2 ** Math.ceil(Math.log2(Math.max(length, 1)));

const packUv = (u: number, v: number) => {
  const max = SHADOW_UV_STEPS - 1;
  const packedU = Math.round(MathUtils.clamp(u, 0, 1) * max);
  const packedV = Math.round(MathUtils.clamp(v, 0, 1) * max);
  return packedU + packedV * SHADOW_UV_STEPS;
};

const buildGeometry = (geometry: BufferGeometry): ShadowGeometry => {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  const hasUv = geometry.hasAttribute("uv");
  const { index } = geometry;
  const vertex = new Vector3();
  const positions = new Float32Array(position.count * 3);
  for (let source = 0; source < position.count; source++)
    vertex.fromBufferAttribute(position, source).toArray(positions, source * 3);
  const elementCount = index?.count ?? position.count;
  const indices = new Uint32Array(Math.floor(elementCount / 3) * 3);
  for (let element = 0; element < indices.length; element++)
    indices[element] = index ? index.getX(element) : element;
  const meshlets = MeshoptClusterizer.buildMeshletsSpatial(
    indices,
    positions,
    3,
    SHADOW_CLUSTER_VERTICES,
    SHADOW_CLUSTER_TRIANGLES,
    SHADOW_CLUSTER_TRIANGLES,
  );

  const sourceToPacked = new Int32Array(position.count).fill(-1);
  const vertexValues = new Float32Array(
    Math.min(position.count, meshlets.vertices.length) * 4,
  );
  const clusters: ShadowGeometry["clusters"] = [];
  const clusterBounds = new Float32Array(meshlets.meshletCount * 8);
  const clusterData = new Uint32Array(
    meshlets.vertices.length + indices.length / 3,
  );
  const bounds = new Box3();
  const clusterBoundsBox = new Box3();
  let vertexCount = 0;
  let offset = 0;
  for (let cluster = 0; cluster < meshlets.meshletCount; cluster++) {
    const { vertices, triangles } = MeshoptClusterizer.extractMeshlet(
      meshlets,
      cluster,
    );
    clusters.push({
      offset,
      vertexCount: vertices.length,
      triangleCount: triangles.length / 3,
    });
    clusterBoundsBox.makeEmpty();
    for (const source of vertices) {
      vertex.fromBufferAttribute(position, source);
      clusterBoundsBox.expandByPoint(vertex);
      const isNewVertex = sourceToPacked[source] < 0;
      const packed = isNewVertex ? vertexCount : sourceToPacked[source];
      vertexCount += Number(isNewVertex);
      sourceToPacked[source] = packed;
      vertex.toArray(vertexValues, packed * 4);
      const packedUv = hasUv ? packUv(uv.getX(source), uv.getY(source)) : 0;
      vertexValues[packed * 4 + 3] = packedUv;
      clusterData[offset++] = packed;
    }
    for (let corner = 0; corner < triangles.length; corner += 3)
      clusterData[offset++] =
        triangles[corner] |
        (triangles[corner + 1] << 8) |
        (triangles[corner + 2] << 16);
    clusterBoundsBox.min.toArray(clusterBounds, cluster * 8);
    clusterBoundsBox.max.toArray(clusterBounds, cluster * 8 + 4);
    bounds.union(clusterBoundsBox);
  }
  return {
    vertices: vertexValues.subarray(0, vertexCount * 4),
    clusterData: clusterData.subarray(0, offset),
    clusters,
    clusterBounds,
    bounds,
  };
};

const getMaskId = (masks: ShadowMask[], caster: CasterEntry) => {
  const { opacityNode, alphaTest } = caster;
  if (!opacityNode) return 0;
  const index = masks.findIndex(
    (mask) => mask.opacityNode === opacityNode && mask.alphaTest === alphaTest,
  );
  if (index >= 0) return index + 1;
  masks.push({ opacityNode, alphaTest });
  return masks.length;
};
