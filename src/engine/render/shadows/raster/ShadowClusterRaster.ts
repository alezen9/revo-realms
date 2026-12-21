import type { Node } from "three/webgpu";
import {
  atomicLoad,
  atomicMin,
  atomicOr,
  atomicStore,
  Break,
  countTrailingZeros,
  Fn,
  If,
  localId,
  Loop,
  numWorkgroups,
  uint,
  uvec2,
  uvec3,
  vec2,
  vec3,
  workgroupArray,
  workgroupBarrier,
  workgroupId,
} from "three/tsl";
import {
  DEPTH_STEPS_PER_METER,
  getDepthIndex,
  SLICES_PER_PAGE,
} from "../pages/ShadowPageCache";
import {
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";
import type { ShadowCasterGroup } from "../casters/ShadowCasterGroup";
import {
  SHADOW_CLUSTER_TRIANGLES,
  SHADOW_CLUSTER_VERTICES,
} from "../casters/shadowClusters";
import {
  getLightPosition,
  getPageMeters,
  getPageOrigin,
} from "../pages/ShadowClipmap";
import type { ShadowLayer } from "../ShadowLayer";
import { FIRST_PAIR, PAIR_COUNT } from "./ShadowClusterCulling";

const TRIANGLES_PER_MASK = 32;
const TRIANGLE_MASK_COUNT = Math.ceil(
  SHADOW_CLUSTER_TRIANGLES / TRIANGLES_PER_MASK,
);
const COOPERATIVE_TEXEL_COUNT = 16;

export class ShadowClusterRaster {
  // xy -> page texel, z -> distance along the sun ray
  private readonly projectedVertices = workgroupArray(
    "vec3",
    SHADOW_CLUSTER_VERTICES,
  );
  private readonly triangleUvs = workgroupArray(
    "vec2",
    SHADOW_CLUSTER_VERTICES,
  );
  private readonly largeTriangles = workgroupArray(
    "uint",
    TRIANGLE_MASK_COUNT,
  ).toAtomic();
  readonly node;

  constructor(
    private readonly group: ShadowCasterGroup,
    private readonly layer: ShadowLayer,
  ) {
    this.node = this.rasterizeClusters()
      .computeKernel([SHADOW_CLUSTER_TRIANGLES])
      .setName(`Shadow ${layer.kind} raster`);
    Object.assign(this.node, { dispatchSize: layer.culling.queueAttribute });
  }

  private rasterizeClusters = Fn(() => {
    const { group, layer } = this;
    const lane = localId.x;
    const pairCount = layer.culling.readQueue.element(PAIR_COUNT);
    Loop(
      {
        start: workgroupId.x,
        end: pairCount,
        type: "uint",
        update: numWorkgroups.x,
      },
      ({ i: pairIndex }) => {
        const pairStart = pairIndex.mul(2).add(FIRST_PAIR).toVar();
        const slot = layer.culling.readQueue.element(pairStart).toVar();
        const cluster = layer.culling.readQueue.element(pairStart.add(1));
        const record = layer.cache.readRecords.element(slot).toVar();
        const row = group.getRow(cluster).toVar();
        const instance = row.x;
        const dataOffset = row.y;
        const triangleCount = row.w.bitAnd(255);
        const vertexCount = row.w.shiftRight(8).bitAnd(255).toVar();
        const maskId = row.w.shiftRight(16).toVar();
        const pageMeters = getPageMeters(record.w).toVar();
        const pageOrigin = getPageOrigin(record.xyz).toVar();
        const pageSlice = vec2(pageOrigin.z, pageMeters.z).toVar();
        If(lane.lessThan(TRIANGLE_MASK_COUNT), () => {
          atomicStore(this.largeTriangles.element<"uint">(lane), 0);
        });
        Loop(
          {
            start: lane,
            end: vertexCount,
            type: "uint",
            update: SHADOW_CLUSTER_TRIANGLES,
          },
          ({ i: localVertex }) => {
            const vertexIndex = group
              .getVertexIndex(dataOffset, localVertex)
              .toVar();
            const world = group.getVertex(instance, vertexIndex).toVar();
            const projected = this.projectVertex(world, pageMeters, pageOrigin);
            this.projectedVertices
              .element<"vec3">(localVertex)
              .assign(projected);
            if (group.hasMasks)
              If(maskId.notEqual(0), () => {
                const uv = group.getVertexUv(instance, vertexIndex);
                this.triangleUvs.element<"vec2">(localVertex).assign(uv);
              });
          },
        );
        workgroupBarrier();

        If(lane.lessThan(triangleCount), () => {
          const triangle = group.getTriangle(dataOffset, vertexCount, lane);
          const target = uvec3(slot, maskId, lane);
          this.rasterizeTriangle(triangle, target, pageSlice, uint(0), uint(1));
        });
        workgroupBarrier();

        Loop(TRIANGLE_MASK_COUNT, ({ i }) => {
          const mask = uint(i);
          const largeMask = this.largeTriangles.element<"uint">(mask);
          const bits = atomicLoad(largeMask).toVar();
          Loop(() => {
            If(bits.equal(0), () => {
              Break();
            });
            const bitIndex = uint(0).toVar();
            bitIndex.assign(countTrailingZeros(bits));
            const triangleIndex = mask.mul(TRIANGLES_PER_MASK).add(bitIndex);
            const triangle = group.getTriangle(
              dataOffset,
              vertexCount,
              triangleIndex,
            );
            const target = uvec3(slot, maskId, triangleIndex);
            this.rasterizeTriangle(
              triangle,
              target,
              pageSlice,
              lane,
              uint(SHADOW_CLUSTER_TRIANGLES),
            );
            bits.assign(bits.bitAnd(bits.sub(1)));
          });
        });
        workgroupBarrier();
      },
    );
  });

  private projectVertex = Fn<
    [world: Node<"vec3">, pageMeters: Node<"vec3">, pageOrigin: Node<"vec3">],
    Node<"vec3">
  >(([world, pageMeters, pageOrigin]) => {
    const lightPosition = getLightPosition(world).toVar();
    const pagePosition = lightPosition.xy.div(pageMeters.xy).sub(pageOrigin.xy);
    const texel = pagePosition.mul(SHADOW_PAGE_TEXELS).add(SHADOW_PAGE_APRON);
    return vec3(texel, lightPosition.z);
  });

  // target: x -> slot, y -> mask id, z -> triangle index
  // pageSlice: x -> the page's own slice, y -> slice depth in meters
  private rasterizeTriangle = Fn<
    [
      triangle: Node<"uvec3">,
      target: Node<"uvec3">,
      pageSlice: Node<"vec2">,
      firstLane: Node<"uint">,
      laneStride: Node<"uint">,
    ],
    void
  >(([triangle, target, pageSlice, firstLane, laneStride]) => {
    const { group, layer, projectedVertices, triangleUvs } = this;
    const slot = target.x;
    const maskId = target.y;
    const triangleIndex = target.z;
    const first = projectedVertices.element<"vec3">(triangle.x).toVar();
    const second = projectedVertices.element<"vec3">(triangle.y).toVar();
    const third = projectedVertices.element<"vec3">(triangle.z).toVar();
    const area = getEdgeValue(first.xy, second.xy, third.xy).toVar();
    const minimum = first.xy.min(second.xy).min(third.xy).sub(0.5);
    const maximum = first.xy.max(second.xy).max(third.xy).sub(0.5);
    const isPastPageStart = maximum.x.min(maximum.y).greaterThanEqual(0);
    const isBeforePageEnd = minimum.x
      .max(minimum.y)
      .lessThan(SHADOW_STORED_PAGE_TEXELS);
    const hasArea = area.abs().greaterThan(1e-8);
    const nearest = first.z.min(second.z).min(third.z);
    const farthest = first.z.max(second.z).max(third.z);
    const nearestSlice = getSlicesTowardSun(nearest, pageSlice);
    const farthestSlice = getSlicesTowardSun(farthest, pageSlice);
    const isInRange = nearestSlice
      .greaterThanEqual(0)
      .and(farthestSlice.lessThan(SLICES_PER_PAGE));
    const isOnPage = isPastPageStart
      .and(isBeforePageEnd)
      .and(hasArea)
      .and(isInRange);
    const firstTexel = uvec2(
      minimum.ceil().clamp(0, SHADOW_STORED_PAGE_TEXELS - 1),
    ).toVar();
    const lastTexel = uvec2(
      maximum.floor().clamp(0, SHADOW_STORED_PAGE_TEXELS - 1),
    ).toVar();
    const width = lastTexel.x.sub(firstTexel.x).add(1).toVar();
    const height = lastTexel.y.sub(firstTexel.y).add(1);
    const hasColumns = lastTexel.x.greaterThanEqual(firstTexel.x);
    const hasRows = lastTexel.y.greaterThanEqual(firstTexel.y);
    const hasTexels = isOnPage.and(hasColumns).and(hasRows);
    const texelCount = hasTexels.select(width.mul(height), uint(0));
    const isSingleLane = laneStride.equal(1);
    const isLarge = texelCount.greaterThan(COOPERATIVE_TEXEL_COUNT);
    const isDeferred = isSingleLane.and(isLarge).toVar();
    If(isDeferred, () => {
      const mask = triangleIndex.div(TRIANGLES_PER_MASK);
      const bit = uint(1).shiftLeft(triangleIndex.mod(TRIANGLES_PER_MASK));
      atomicOr(this.largeTriangles.element<"uint">(mask), bit);
    });
    const rasterCount = isDeferred.select(uint(0), texelCount).toVar();
    Loop(
      { start: firstLane, end: rasterCount, type: "uint", update: laneStride },
      ({ i: texelIndex }) => {
        const x = firstTexel.x.add(texelIndex.mod(width)).toVar();
        const y = firstTexel.y.add(texelIndex.div(width)).toVar();
        const center = vec2(x, y).add(0.5);
        const firstWeight = getEdgeValue(second.xy, third.xy, center)
          .div(area)
          .toVar();
        const secondWeight = getEdgeValue(third.xy, first.xy, center)
          .div(area)
          .toVar();
        const thirdWeight = getEdgeValue(first.xy, second.xy, center)
          .div(area)
          .toVar();
        const smallestWeight = firstWeight.min(secondWeight).min(thirdWeight);
        const distance = first.z
          .mul(firstWeight)
          .add(second.z.mul(secondWeight))
          .add(third.z.mul(thirdWeight))
          .toVar();
        // 0 -> own slice, 1 -> the next one toward the sun
        const slice = getSlicesTowardSun(distance, pageSlice).toVar();
        const isInPage = slice
          .greaterThanEqual(0)
          .and(slice.lessThan(SLICES_PER_PAGE));
        const isCovered = smallestWeight
          .greaterThanEqual(0)
          .and(isInPage)
          .toVar();
        if (group.hasMasks)
          If(isCovered.and(maskId.notEqual(0)), () => {
            const firstUv = triangleUvs
              .element<"vec2">(triangle.x)
              .mul(firstWeight);
            const secondUv = triangleUvs
              .element<"vec2">(triangle.y)
              .mul(secondWeight);
            const thirdUv = triangleUvs
              .element<"vec2">(triangle.z)
              .mul(thirdWeight);
            const texelUv = firstUv.add(secondUv).add(thirdUv);
            isCovered.assign(group.isMaskSolid(maskId, texelUv));
          });
        If(isCovered, () => {
          const depthIndex = getDepthIndex(slot, uvec2(x, y));
          const depth = layer.cache.depth.element(depthIndex.add(uint(slice)));
          atomicMin(depth, uint(distance.mul(DEPTH_STEPS_PER_METER)));
        });
      },
    );
  }, "void");
}

const getEdgeValue = Fn<
  [from: Node<"vec2">, to: Node<"vec2">, point: Node<"vec2">],
  Node<"float">
>(([from, to, point]) => {
  const edge = to.sub(from);
  const toPoint = point.sub(from);
  return edge.x.mul(toPoint.y).sub(edge.y.mul(toPoint.x));
});

const getSlicesTowardSun = Fn<
  [distance: Node<"float">, pageSlice: Node<"vec2">],
  Node<"float">
>(([distance, pageSlice]) => {
  const slice = distance.div(pageSlice.y).floor();
  return pageSlice.x.sub(slice);
});
