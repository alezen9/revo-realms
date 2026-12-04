import type { VSMCaster } from "./VSMCasters";
import { VSM_MASK_WORDS, type VSMPreparedGeometry } from "./shadowMeshlets";

type Instance = { caster: VSMCaster; id: number };
type Mask = {
  opacityNode: NonNullable<VSMCaster["opacityNode"]>;
  alphaTest: number;
};

type GeometryLayout = {
  firstCluster: number;
  vertexOffset: number;
  dataOffset: number;
};

export type VSMBucketContent = {
  instances: Instance[];
  masks: Mask[];
  vertices: Float32Array;
  data: Uint32Array;
  bounds: Float32Array;
  rows: Uint32Array;
};

export const prepareBucketContent = (
  casters: VSMCaster[],
): VSMBucketContent => {
  const geometries = new Map<VSMPreparedGeometry, GeometryLayout>();
  const masks: Mask[] = [];
  const castersAndMasks: { caster: VSMCaster; maskId: number }[] = [];
  let vertexWords = 0;
  let dataWords = 0;
  let clusterCount = 0;
  let instanceClusterCount = 0;
  for (const caster of casters) {
    const { instances, opacityNode, alphaTest } = caster;
    let maskId = 0;
    if (opacityNode) {
      const maskIndex = masks.findIndex(
        (mask) =>
          mask.opacityNode === opacityNode && mask.alphaTest === alphaTest,
      );
      maskId = maskIndex + 1;
      if (maskIndex < 0) {
        masks.push({ opacityNode, alphaTest });
        maskId = masks.length;
      }
    }
    castersAndMasks.push({ caster, maskId });
    for (const { geometry } of instances) {
      instanceClusterCount += geometry.clusters.length;
      if (geometries.has(geometry)) continue;
      geometries.set(geometry, {
        firstCluster: clusterCount,
        vertexOffset: vertexWords / 4,
        dataOffset: dataWords,
      });
      vertexWords += geometry.vertices.length;
      dataWords += geometry.clusterData.length;
      clusterCount += geometry.clusters.length;
    }
  }
  if (masks.length > 65535) throw new Error("Too many VSM opacity masks");

  const vertices = new Float32Array(vertexWords);
  const data = new Uint32Array(dataWords);
  const bounds = new Float32Array(clusterCount * 8);
  const rows = new Uint32Array(instanceClusterCount * 4);
  for (const [
    geometry,
    { firstCluster, vertexOffset, dataOffset },
  ] of geometries) {
    vertices.set(geometry.vertices, vertexOffset * 4);
    bounds.set(geometry.clusterBounds, firstCluster * 8);
    data.set(geometry.clusterData, dataOffset);
    for (const { offset, vertexCount } of geometry.clusters) {
      for (let index = 0; index < vertexCount; index++)
        data[dataOffset + offset + index] += vertexOffset;
    }
  }

  const instances: Instance[] = [];
  const maskWords = masks.length * VSM_MASK_WORDS;
  let rowOffset = 0;
  for (const { caster, maskId } of castersAndMasks) {
    for (const { id, geometry } of caster.instances) {
      const layout = geometries.get(geometry);
      if (!layout) throw new Error("Missing VSM geometry layout");
      const instance = instances.length;
      instances.push({ caster, id });
      for (let cluster = 0; cluster < geometry.clusters.length; cluster++) {
        const { offset, vertexCount, triangleCount } =
          geometry.clusters[cluster];
        rows[rowOffset++] = instance;
        rows[rowOffset++] = maskWords + layout.dataOffset + offset;
        rows[rowOffset++] = layout.firstCluster + cluster;
        rows[rowOffset++] = triangleCount | (vertexCount << 8) | (maskId << 16);
      }
    }
  }
  return { instances, masks, vertices, data, bounds, rows };
};
