import type { Node } from "three/webgpu";
import type { CasterEntry } from "./ShadowCasters";
import { SHADOW_MASK_WORDS, type ShadowGeometry } from "./shadowMeshlets";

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
