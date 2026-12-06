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
  vec2,
  vec3,
  workgroupArray,
  workgroupBarrier,
  workgroupId,
} from "three/tsl";
import type {
  ShadowCasterBucket,
  ShadowRasterEntry,
} from "../casters/ShadowCasterBucket";
import {
  SHADOW_CLUSTER_TRIANGLES,
  SHADOW_CLUSTER_VERTICES,
} from "../casters/shadowMeshlets";
import {
  getLightPosition,
  getPageSize,
  type ShadowLightBasis,
} from "../pages/ShadowClipmap";
import { SHADOW_PAGE_OFFSET, SHADOW_PAGE_TEXELS } from "../shadowConfig";
import type { RasterWorkQueue } from "./RasterWorkQueue";
import { DEPTH_SCALE, PAGE_TEXEL_COUNT, type ShadowPool } from "./ShadowPool";

const createProjectedVertices = () =>
  workgroupArray("vec3", SHADOW_CLUSTER_VERTICES);
const TRIANGLES_PER_MASK = 32;
const TRIANGLE_MASK_COUNT = Math.ceil(
  SHADOW_CLUSTER_TRIANGLES / TRIANGLES_PER_MASK,
);
const createLargeTriangles = () =>
  workgroupArray("uint", TRIANGLE_MASK_COUNT).toAtomic();
const createTriangleUvs = () => workgroupArray("vec2", SHADOW_CLUSTER_VERTICES);
const COOPERATIVE_TEXEL_COUNT = 48;

type RasterArgs = [
  bucket: ShadowCasterBucket,
  depth: ShadowPool["depthNode"],
  casterFlagBase: Node<"uint">,
  projectedVertices: ReturnType<typeof createProjectedVertices>,
  triangleUvs: ReturnType<typeof createTriangleUvs>,
  largeTriangles: ReturnType<typeof createLargeTriangles>,
  lightBasis: ShadowLightBasis,
  sunDirection: Node<"vec3">,
  minimumDistance: Node<"float">,
  maximumDistance: Node<"float">,
];

const getEdgeValue = Fn<
  [from: Node<"vec2">, to: Node<"vec2">, point: Node<"vec2">],
  Node<"float">
>(([from, to, point]) => {
  const edge = to.sub(from);
  const toPoint = point.sub(from);
  return edge.x.mul(toPoint.y).sub(edge.y.mul(toPoint.x));
});

type TriangleRaster = {
  bucket: ShadowCasterBucket;
  depth: ShadowPool["depthNode"];
  casterFlagBase: Node<"uint">;
  entry: ShadowRasterEntry;
  pageBase: Node<"uint">;
  projectedVertices: ReturnType<typeof createProjectedVertices>;
  triangleUvs: ReturnType<typeof createTriangleUvs>;
  largeTriangles: ReturnType<typeof createLargeTriangles>;
};

const rasterizeTriangle = Fn<
  [
    raster: TriangleRaster,
    triangleIndex: Node<"uint">,
    firstLane: Node<"uint">,
    mode: { isSingleLanePass: boolean },
  ],
  void
>(
  ([
    {
      bucket,
      depth,
      casterFlagBase,
      entry,
      pageBase,
      projectedVertices,
      triangleUvs,
      largeTriangles,
    },
    triangleIndex,
    firstLane,
    { isSingleLanePass },
  ]) => {
    const triangle = bucket.getTriangle(entry, triangleIndex);
    const first = projectedVertices.element<"vec3">(triangle.x).toVar();
    const second = projectedVertices.element<"vec3">(triangle.y).toVar();
    const third = projectedVertices.element<"vec3">(triangle.z).toVar();
    const area = getEdgeValue(first.xy, second.xy, third.xy).toVar();
    const minimum = first.xy.min(second.xy).min(third.xy).sub(0.5);
    const maximum = first.xy.max(second.xy).max(third.xy).sub(0.5);
    const isPastPageStart = maximum.x.min(maximum.y).greaterThanEqual(0);
    const isBeforePageEnd = minimum.x
      .max(minimum.y)
      .lessThan(SHADOW_PAGE_TEXELS);
    const hasArea = area.abs().greaterThan(1e-8);
    const isOnPage = isPastPageStart.and(isBeforePageEnd).and(hasArea);
    const firstTexel = uvec2(
      minimum.ceil().clamp(0, SHADOW_PAGE_TEXELS - 1),
    ).toVar();
    const lastTexel = uvec2(
      maximum.floor().clamp(0, SHADOW_PAGE_TEXELS - 1),
    ).toVar();
    const width = lastTexel.x.sub(firstTexel.x).add(1).toVar();
    const height = lastTexel.y.sub(firstTexel.y).add(1);
    const hasColumns = lastTexel.x.greaterThanEqual(firstTexel.x);
    const hasRows = lastTexel.y.greaterThanEqual(firstTexel.y);
    const hasTexels = isOnPage.and(hasColumns).and(hasRows);
    const texelCount = hasTexels.select(width.mul(height), uint(0));
    const isLarge = texelCount.greaterThan(COOPERATIVE_TEXEL_COUNT);
    if (isSingleLanePass) {
      If(isLarge, () => {
        const mask = triangleIndex.div(TRIANGLES_PER_MASK);
        const bit = uint(1).shiftLeft(triangleIndex.mod(TRIANGLES_PER_MASK));
        atomicOr(largeTriangles.element<"uint">(mask), bit);
      });
    }
    const rasterCount = isSingleLanePass
      ? isLarge.select(uint(0), texelCount)
      : texelCount;
    If(rasterCount.greaterThan(0).and(firstLane.equal(0)), () => {
      atomicStore(depth.element(casterFlagBase.add(entry.slot)), 1);
    });
    Loop(
      {
        start: firstLane,
        end: rasterCount,
        type: "uint",
        update: isSingleLanePass ? 1 : SHADOW_CLUSTER_TRIANGLES,
      },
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
        const isInside = smallestWeight.greaterThanEqual(0);
        let isCovered = isInside;
        if (bucket.hasMasks) {
          const isTexelCovered = isInside.toVar();
          If(isInside.and(entry.maskId.notEqual(0)), () => {
            const firstUv = triangleUvs.element<"vec2">(triangle.x);
            const secondUv = triangleUvs.element<"vec2">(triangle.y);
            const thirdUv = triangleUvs.element<"vec2">(triangle.z);
            const texelUv = firstUv
              .mul(firstWeight)
              .add(secondUv.mul(secondWeight))
              .add(thirdUv.mul(thirdWeight));
            const isSolid = bucket.isMaskSolid(entry, texelUv);
            isTexelCovered.assign(isInside.and(isSolid));
          });
          isCovered = isTexelCovered;
        }
        If(isCovered, () => {
          const weightedDepth = first.z
            .mul(firstWeight)
            .add(second.z.mul(secondWeight))
            .add(third.z.mul(thirdWeight));
          const texelDepth = weightedDepth.clamp(0, 1);
          const depthIndex = pageBase.add(y.mul(SHADOW_PAGE_TEXELS)).add(x);
          const storedDepth = uint(texelDepth.mul(DEPTH_SCALE));
          atomicMin(depth.element(depthIndex), storedDepth);
        });
      },
    );
  },
  "void",
);

const rasterizeClusters = Fn<RasterArgs, void>(
  ([
    bucket,
    depth,
    casterFlagBase,
    projectedVertices,
    triangleUvs,
    largeTriangles,
    lightBasis,
    sunDirection,
    minimumDistance,
    maximumDistance,
  ]) => {
    const threadIndex = localId.x;
    Loop(
      {
        start: workgroupId.x,
        end: bucket.getRasterWorkCount(),
        type: "uint",
        update: numWorkgroups.x,
      },
      ({ i: entryIndex }) => {
        const pair = bucket.getRasterEntry(entryIndex).toVar();
        const entry = bucket.unpackEntry(pair);
        const triangleCount = entry.triangleCount;
        const pageSize = getPageSize(entry.level).toVar();
        const pageOrigin = vec2(entry.pageCoordinate)
          .sub(SHADOW_PAGE_OFFSET)
          .toVar();
        const depthRange = maximumDistance.sub(minimumDistance);
        If(threadIndex.lessThan(TRIANGLE_MASK_COUNT), () => {
          atomicStore(largeTriangles.element<"uint">(threadIndex), 0);
        });
        Loop(
          {
            start: threadIndex,
            end: entry.vertexCount,
            type: "uint",
            update: SHADOW_CLUSTER_TRIANGLES,
          },
          ({ i: localVertex }) => {
            const vertexIndex = bucket
              .getVertexIndex(entry, localVertex)
              .toVar();
            const casterVertex = bucket.getVertex(entry, vertexIndex).toVar();
            const world = casterVertex.xyz;
            const lightPosition = getLightPosition(world, lightBasis);
            const texel = lightPosition
              .div(pageSize)
              .sub(pageOrigin)
              .mul(SHADOW_PAGE_TEXELS);
            const vertexDistance = world.dot(sunDirection).add(casterVertex.w);
            const vertexDepth = vertexDistance
              .sub(minimumDistance)
              .div(depthRange);
            projectedVertices
              .element<"vec3">(localVertex)
              .assign(vec3(texel, vertexDepth));
            if (bucket.hasMasks)
              If(entry.maskId.notEqual(0), () => {
                triangleUvs
                  .element<"vec2">(localVertex)
                  .assign(bucket.getUv(vertexIndex));
              });
          },
        );

        workgroupBarrier();
        const pageBase = entry.slot.mul(PAGE_TEXEL_COUNT).toVar();
        const raster = {
          bucket,
          depth,
          casterFlagBase,
          entry,
          pageBase,
          projectedVertices,
          triangleUvs,
          largeTriangles,
        };
        If(threadIndex.lessThan(triangleCount), () => {
          rasterizeTriangle(raster, threadIndex, uint(0), {
            isSingleLanePass: true,
          });
        });
        workgroupBarrier();
        Loop(TRIANGLE_MASK_COUNT, ({ i }) => {
          const mask = uint(i);
          const bits = atomicLoad(largeTriangles.element<"uint">(mask)).toVar();
          Loop(() => {
            If(bits.equal(0), () => {
              Break();
            });
            const bitIndex = uint(0).toVar();
            bitIndex.assign(countTrailingZeros(bits));
            const triangleIndex = mask.mul(TRIANGLES_PER_MASK).add(bitIndex);
            rasterizeTriangle(raster, triangleIndex, threadIndex, {
              isSingleLanePass: false,
            });
            bits.assign(bits.bitAnd(bits.sub(1)));
          });
        });
        workgroupBarrier();
      },
    );
  },
);

export const createRasterNode = (
  bucket: ShadowCasterBucket,
  pool: ShadowPool,
  lightBasis: ShadowLightBasis,
  sunDirection: Node<"vec3">,
  dispatchSize: RasterWorkQueue["attribute"],
  label: string,
) => {
  const node = rasterizeClusters(
    bucket,
    pool.depthNode,
    uint(pool.casterFlagBase),
    createProjectedVertices(),
    createTriangleUvs(),
    createLargeTriangles(),
    lightBasis,
    sunDirection,
    pool.minimumDistance,
    pool.maximumDistance,
  ).computeKernel([SHADOW_CLUSTER_TRIANGLES]);
  Object.assign(node, { dispatchSize });
  node.name = `${label} raster`;
  return node;
};
