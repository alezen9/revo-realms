import {
  Box3,
  BufferAttribute,
  MathUtils,
  Vector3,
  type BufferGeometry,
} from "three";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";

export const SHADOW_CLUSTER_TRIANGLES = 64;
export const SHADOW_CLUSTER_VERTICES = SHADOW_CLUSTER_TRIANGLES * 3;
export const SHADOW_MASK_SIZE = 256;
export const SHADOW_MASK_WORDS = SHADOW_MASK_SIZE ** 2 / 32;
export const SHADOW_UV_STEPS = 4096;

type GeometryRange = { start: number; count: number };

export type ShadowPreparedGeometry = {
  vertices: Float32Array;
  clusterData: Uint32Array;
  clusters: { offset: number; vertexCount: number; triangleCount: number }[];
  clusterBounds: Float32Array;
  bounds: Box3;
};

export const nextBufferCapacity = (length: number) =>
  2 ** Math.ceil(Math.log2(Math.max(length, 1)));

const packUv = (u: number, v: number) => {
  const max = SHADOW_UV_STEPS - 1;
  const packedU = Math.round(MathUtils.clamp(u, 0, 1) * max);
  const packedV = Math.round(MathUtils.clamp(v, 0, 1) * max);
  return packedU + packedV * SHADOW_UV_STEPS;
};

const buildGeometry = (
  geometry: BufferGeometry,
  { start, count }: GeometryRange,
) => {
  const position = geometry.getAttribute("position");
  if (
    !(position instanceof BufferAttribute) ||
    !(position.array instanceof Float32Array)
  )
    throw new Error("Shadow positions must use a non-interleaved Float32Array");
  const { index } = geometry;
  const total = index?.count ?? position.count;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(count) ||
    start < 0 ||
    count < 0 ||
    start + count > total
  )
    throw new Error(`Invalid shadow geometry range: ${geometry.name}`);

  const indices = new Uint32Array(Math.floor(count / 3) * 3);
  for (let element = 0; element < indices.length; element++) {
    const vertex = index ? index.getX(start + element) : start + element;
    if (vertex >= position.count)
      throw new Error(`Invalid shadow index: ${geometry.name}`);
    indices[element] = vertex;
  }
  const meshlets = MeshoptClusterizer.buildMeshletsSpatial(
    indices,
    position.array,
    position.itemSize,
    SHADOW_CLUSTER_VERTICES,
    SHADOW_CLUSTER_TRIANGLES,
    SHADOW_CLUSTER_TRIANGLES,
  );

  const uv = geometry.getAttribute("uv");
  const sourceToPacked = new Int32Array(position.count).fill(-1);
  const vertexValues = new Float32Array(
    Math.min(position.count, meshlets.vertices.length) * 4,
  );
  const clusters: ShadowPreparedGeometry["clusters"] = [];
  const clusterBounds = new Float32Array(meshlets.meshletCount * 8);
  const clusterData = new Uint32Array(
    meshlets.vertices.length + indices.length / 3,
  );
  const bounds = new Box3();
  const clusterBoundsBox = new Box3();
  const vertex = new Vector3();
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
      let packed = sourceToPacked[source];
      if (packed < 0) {
        packed = vertexCount++;
        sourceToPacked[source] = packed;
        vertex.toArray(vertexValues, packed * 4);
        if (uv)
          vertexValues[packed * 4 + 3] = packUv(
            uv.getX(source),
            uv.getY(source),
          );
      }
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

const getAttributeVersion = (
  attribute: ReturnType<BufferGeometry["getAttribute"]> | null,
) => {
  if (!attribute) return -1;
  return attribute instanceof BufferAttribute
    ? attribute.version
    : attribute.data.version;
};

type GeometryEntry = {
  prepared: ShadowPreparedGeometry;
  position: ReturnType<BufferGeometry["getAttribute"]>;
  positionVersion: number;
  index: BufferGeometry["index"];
  indexVersion: number;
  uv: ReturnType<BufferGeometry["getAttribute"]>;
  uvVersion: number;
};

export class ShadowGeometryCache {
  private geometries = new WeakMap<
    BufferGeometry,
    Map<string, GeometryEntry>
  >();

  get(geometry: BufferGeometry, range: GeometryRange) {
    const position = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    const { index } = geometry;
    const positionVersion = getAttributeVersion(position);
    const indexVersion = getAttributeVersion(index);
    const uvVersion = getAttributeVersion(uv);
    const key = `${range.start}:${range.count}`;
    let ranges = this.geometries.get(geometry);
    if (!ranges) {
      ranges = new Map();
      this.geometries.set(geometry, ranges);
    }
    const entry = ranges.get(key);
    if (
      entry?.position === position &&
      entry.positionVersion === positionVersion &&
      entry.index === index &&
      entry.indexVersion === indexVersion &&
      entry.uv === uv &&
      entry.uvVersion === uvVersion
    )
      return entry.prepared;

    const prepared = buildGeometry(geometry, range);
    ranges.set(key, {
      prepared,
      position,
      positionVersion,
      index,
      indexVersion,
      uv,
      uvVersion,
    });
    return prepared;
  }
}
