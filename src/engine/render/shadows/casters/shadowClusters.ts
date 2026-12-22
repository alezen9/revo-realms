import { Box3, MathUtils, Vector3, type BufferGeometry } from "three";
import { MeshoptClusterizer, type Meshlet } from "meshoptimizer/clusterizer";
import type { CasterEntry } from "./ShadowCasters";

export const SHADOW_CLUSTER_TRIANGLES = 64;
export const SHADOW_CLUSTER_VERTICES = SHADOW_CLUSTER_TRIANGLES * 3;
export const SHADOW_UV_STEPS = 4096;

export type ShadowGeometry = {
  vertices: Float32Array;
  clusterData: Uint32Array;
  clusters: { offset: number; vertexCount: number; triangleCount: number }[];
  clusterBounds: Float32Array;
  bounds: Box3;
};

const vertex = new Vector3();
const clusterBox = new Box3();
const geometries = new WeakMap<BufferGeometry, ShadowGeometry>();

export const getShadowGeometry = (geometry: BufferGeometry) => {
  const cached = geometries.get(geometry);
  if (cached) return cached;
  const shadowGeometry = buildGeometry(geometry);
  geometries.set(geometry, shadowGeometry);
  return shadowGeometry;
};

type GeometryLayout = {
  firstCluster: number;
  vertexOffset: number;
  dataOffset: number;
};

type CasterLayout = {
  caster: CasterEntry;
  layout: GeometryLayout;
};

export type ShadowGroupContent = {
  firstCaster: CasterEntry;
  instances: { caster: CasterEntry; id: number }[];
  vertices: Float32Array;
  clusterData: Uint32Array;
  clusterBounds: Float32Array;
  clusterLayouts: Uint32Array;
};

export const packGroupContent = (
  casters: CasterEntry[],
): ShadowGroupContent => {
  const layouts = new Map<ShadowGeometry, GeometryLayout>();
  const casterLayouts: CasterLayout[] = [];
  let vertexValueCount = 0;
  let clusterDataCount = 0;
  let clusterCount = 0;
  let instanceClusterCount = 0;
  for (const caster of casters) {
    const { geometry } = caster;
    let layout = layouts.get(geometry);
    if (!layout) {
      layout = {
        firstCluster: clusterCount,
        vertexOffset: vertexValueCount / 4,
        dataOffset: clusterDataCount,
      };
      layouts.set(geometry, layout);
      clusterCount += geometry.clusters.length;
      vertexValueCount += geometry.vertices.length;
      clusterDataCount += geometry.clusterData.length;
    }
    casterLayouts.push({ caster, layout });
    instanceClusterCount += geometry.clusters.length * caster.instanceCount;
  }

  const vertices = new Float32Array(vertexValueCount);
  const clusterData = new Uint32Array(clusterDataCount);
  const clusterBounds = new Float32Array(clusterCount * 8);
  for (const [geometry, layout] of layouts) {
    vertices.set(geometry.vertices, layout.vertexOffset * 4);
    clusterBounds.set(geometry.clusterBounds, layout.firstCluster * 8);
    copyClusters(geometry, layout, clusterData);
  }

  const content: ShadowGroupContent = {
    firstCaster: casters[0],
    instances: [],
    vertices,
    clusterData,
    clusterBounds,
    clusterLayouts: new Uint32Array(instanceClusterCount * 4),
  };
  let offset = 0;
  for (const casterLayout of casterLayouts)
    offset = packCaster(content, casterLayout, offset);
  return content;
};

const packCaster = (
  content: ShadowGroupContent,
  casterLayout: CasterLayout,
  offset: number,
) => {
  const { caster } = casterLayout;
  const { instances } = content;
  for (let id = 0; id < caster.instanceCount; id++) {
    offset = writeInstanceClusters(content, casterLayout, offset);
    instances.push({ caster, id });
  }
  return offset;
};

const writeInstanceClusters = (
  content: ShadowGroupContent,
  casterLayout: CasterLayout,
  offset: number,
) => {
  const { instances, clusterLayouts } = content;
  const { caster, layout } = casterLayout;
  const { geometry, maskId } = caster;
  const { clusters } = geometry;
  const instanceIndex = instances.length;
  for (let index = 0; index < clusters.length; index++) {
    const { offset: dataOffset, vertexCount, triangleCount } = clusters[index];
    clusterLayouts[offset++] = instanceIndex;
    clusterLayouts[offset++] = layout.dataOffset + dataOffset;
    clusterLayouts[offset++] = layout.firstCluster + index;
    clusterLayouts[offset++] =
      triangleCount | (vertexCount << 8) | (maskId << 16);
  }
  return offset;
};

const copyClusters = (
  geometry: ShadowGeometry,
  layout: GeometryLayout,
  target: Uint32Array,
) => {
  const { vertexOffset, dataOffset } = layout;
  target.set(geometry.clusterData, dataOffset);
  for (const { offset, vertexCount } of geometry.clusters) {
    const start = dataOffset + offset;
    for (let vertex = start; vertex < start + vertexCount; vertex++)
      target[vertex] += vertexOffset;
  }
};

const packUv = (u: number, v: number) => {
  const max = SHADOW_UV_STEPS - 1;
  const packedU = Math.round(MathUtils.clamp(u, 0, 1) * max);
  const packedV = Math.round(MathUtils.clamp(v, 0, 1) * max);
  return packedU + packedV * SHADOW_UV_STEPS;
};

const buildGeometry = (geometry: BufferGeometry): ShadowGeometry => {
  const position = geometry.getAttribute("position");
  const { index } = geometry;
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
  const hasUv = geometry.hasAttribute("uv");
  const uv = geometry.getAttribute("uv");
  const vertexValues = new Float32Array(
    Math.min(position.count, meshlets.vertices.length) * 4,
  );
  const bounds = new Box3();
  let vertexCount = 0;
  for (const source of meshlets.vertices) {
    if (sourceToPacked[source] >= 0) continue;
    sourceToPacked[source] = vertexCount;
    const start = vertexCount * 4;
    vertex.fromBufferAttribute(position, source).toArray(vertexValues, start);
    bounds.expandByPoint(vertex);
    if (hasUv)
      vertexValues[start + 3] = packUv(uv.getX(source), uv.getY(source));
    vertexCount++;
  }

  for (let i = 0; i < meshlets.vertices.length; i++)
    meshlets.vertices[i] = sourceToPacked[meshlets.vertices[i]];

  const shadow: ShadowGeometry = {
    vertices: vertexValues.subarray(0, vertexCount * 4),
    clusterData: new Uint32Array(meshlets.vertices.length + indices.length / 3),
    clusters: [],
    clusterBounds: new Float32Array(meshlets.meshletCount * 8),
    bounds,
  };
  let offset = 0;
  for (let cluster = 0; cluster < meshlets.meshletCount; cluster++) {
    const meshlet = MeshoptClusterizer.extractMeshlet(meshlets, cluster);
    offset = packMeshlet(shadow, meshlet, offset);
  }
  shadow.clusterData = shadow.clusterData.subarray(0, offset);
  return shadow;
};

const packMeshlet = (
  shadow: ShadowGeometry,
  meshlet: Meshlet,
  offset: number,
) => {
  const { vertices, triangles } = meshlet;
  const { clusters, clusterData, clusterBounds } = shadow;
  const boundsOffset = clusters.length * 8;
  clusters.push({
    offset,
    vertexCount: vertices.length,
    triangleCount: triangles.length / 3,
  });

  clusterBox.makeEmpty();
  for (const index of vertices) {
    vertex.fromArray(shadow.vertices, index * 4);
    clusterBox.expandByPoint(vertex);
    clusterData[offset++] = index;
  }
  clusterBox.min.toArray(clusterBounds, boundsOffset);
  clusterBox.max.toArray(clusterBounds, boundsOffset + 4);

  for (let corner = 0; corner < triangles.length; corner += 3)
    clusterData[offset++] =
      triangles[corner] |
      (triangles[corner + 1] << 8) |
      (triangles[corner + 2] << 16);
  return offset;
};
