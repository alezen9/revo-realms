import type { Node } from "three/webgpu";
import {
  atomicLoad,
  atomicOr,
  atomicStore,
  Break,
  countTrailingZeros,
  float,
  Fn,
  If,
  localId,
  log2,
  Loop,
  numWorkgroups,
  step,
  uint,
  uvec2,
  uvec3,
  vec2,
  vec3,
  vec4,
  workgroupArray,
  workgroupBarrier,
  workgroupId,
} from "three/tsl";
import { getTexelIndex, POINTS_PER_TEXEL } from "../pages/ShadowPageCache";
import {
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_STORED_PAGE_TEXELS,
} from "../shadowConfig";
import type { ShadowCasterGroup } from "../casters/ShadowCasterGroup";
import type { ShadowCasterGroups } from "../casters/ShadowCasterGroups";
import {
  SHADOW_CLUSTER_TRIANGLES,
  SHADOW_CLUSTER_VERTICES,
} from "../casters/shadowClusters";
import { SHADOW_MASK_SIZE, shadowMasks } from "../casters/ShadowMasks";
import { getPageOrigin, getPagePosition } from "../pages/ShadowClipmap";
import { getPairCluster, getPairSlot } from "./ShadowRasterQueue";

const TRIANGLES_PER_MASK = 32;
const TRIANGLE_MASK_COUNT = Math.ceil(
  SHADOW_CLUSTER_TRIANGLES / TRIANGLES_PER_MASK,
);
const COOPERATIVE_TEXEL_COUNT = 16;
// how far the outermost places of a texel sit from its center along each axis
const OUTER_PLACE = 3 / 8;
// a texel's points share four places, bit n sits at place n % 4
const PLACES_TO_POINTS = 0x1111;
const REPEATED_POINTS = 2 ** POINTS_PER_TEXEL + 1;
// 2^32 divided by the golden ratio, spreads neighbouring numbers evenly
const GOLDEN_RATIO = 2654435769;
const BITS_PER_TURN = Math.log2(POINTS_PER_TEXEL);

export class ShadowClusterRaster {
  // xy -> page texel
  // z -> place in the page's slice, 0 -> its start toward the sun, 1 -> its end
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
    private readonly groups: ShadowCasterGroups,
  ) {
    this.node = this.rasterizeClusters()
      .computeKernel([SHADOW_CLUSTER_TRIANGLES])
      .setName("Shadow raster");
    Object.assign(this.node, { dispatchSize: groups.queue.attribute });
  }

  private rasterizeClusters = Fn(() => {
    const { group } = this;
    const { cache, queue } = this.groups;
    const lane = localId.x;
    const pairCount = queue.getPairCount();
    Loop(
      {
        start: workgroupId.x,
        end: pairCount,
        type: "uint",
        update: numWorkgroups.x,
      },
      ({ i: pairIndex }) => {
        const pair = queue.getPair(pairIndex).toVar();
        const slot = getPairSlot(pair).toVar();
        const cluster = getPairCluster(pair);
        const record = cache.readRecords.element(slot).toVar();
        const row = group.getRow(cluster).toVar();
        const instance = row.x;
        const dataOffset = row.y;
        const triangleCount = row.w.bitAnd(255);
        const vertexCount = row.w.shiftRight(8).bitAnd(255).toVar();
        const maskId = row.w.shiftRight(16).toVar();
        const pageOrigin = getPageOrigin(record.xyz).toVar();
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
            const position = getPagePosition(world, record.w).toVar();
            this.projectedVertices
              .element<"vec3">(localVertex)
              .assign(getStoredPosition(position.sub(pageOrigin)));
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
          this.rasterizeTriangle(triangle, target, uint(0), uint(1));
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

  // target: x -> slot, y -> mask id, z -> triangle index
  private rasterizeTriangle = Fn<
    [
      triangle: Node<"uvec3">,
      target: Node<"uvec3">,
      firstLane: Node<"uint">,
      laneStride: Node<"uint">,
    ],
    void
  >(([triangle, target, firstLane, laneStride]) => {
    const { projectedVertices, triangleUvs } = this;
    const { cache } = this.groups;
    const slot = target.x;
    const maskId = target.y;
    const triangleIndex = target.z;
    const first = projectedVertices.element<"vec3">(triangle.x).toVar();
    const second = projectedVertices.element<"vec3">(triangle.y).toVar();
    const third = projectedVertices.element<"vec3">(triangle.z).toVar();
    const area = getEdgeValue(first.xy, second.xy, third.xy).toVar();
    const minimum = first.xy
      .min(second.xy)
      .min(third.xy)
      .sub(0.5 + OUTER_PLACE);
    const maximum = first.xy
      .max(second.xy)
      .max(third.xy)
      .sub(0.5 - OUTER_PLACE);
    const isPastPageStart = maximum.x.min(maximum.y).greaterThanEqual(0);
    const isBeforePageEnd = minimum.x
      .max(minimum.y)
      .lessThan(SHADOW_STORED_PAGE_TEXELS);
    const hasArea = area.abs().greaterThan(1e-8);
    const nearest = first.z.min(second.z).min(third.z);
    const farthest = first.z.max(second.z).max(third.z);
    const isInRange = nearest.lessThan(1).and(farthest.greaterThanEqual(0));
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
    If(isSingleLane.and(hasTexels), () => {
      cache.addCaster(slot, firstTexel, lastTexel, nearest.max(0));
    });
    If(isDeferred, () => {
      const mask = triangleIndex.div(TRIANGLES_PER_MASK);
      const bit = uint(1).shiftLeft(triangleIndex.mod(TRIANGLES_PER_MASK));
      atomicOr(this.largeTriangles.element<"uint">(mask), bit);
    });
    const rasterCount = isDeferred.select(uint(0), texelCount).toVar();

    // change of the three corner weights over one texel
    const columnSteps = vec3(
      second.y.sub(third.y),
      third.y.sub(first.y),
      first.y.sub(second.y),
    )
      .div(area)
      .toVar();
    const rowSteps = vec3(
      third.x.sub(second.x),
      first.x.sub(third.x),
      second.x.sub(first.x),
    )
      .div(area)
      .toVar();
    const firstOffsets = getPlaceOffsets(columnSteps.x, rowSteps.x).toVar();
    const secondOffsets = getPlaceOffsets(columnSteps.y, rowSteps.y).toVar();
    const thirdOffsets = getPlaceOffsets(columnSteps.z, rowSteps.z).toVar();

    const firstUv = triangleUvs.element<"vec2">(triangle.x).toVar();
    const secondUv = triangleUvs.element<"vec2">(triangle.y).toVar();
    const thirdUv = triangleUvs.element<"vec2">(triangle.z).toVar();
    const uvArea = getEdgeValue(firstUv, secondUv, thirdUv).abs();
    const maskTexelsPerTexel = uvArea
      .mul(SHADOW_MASK_SIZE ** 2)
      .div(area.abs());
    // a mip texel covers four times the area of the one before
    const mip = log2(maskTexelsPerTexel.max(1)).div(2).toVar();
    // casters over each other fill different points
    const pointTurn = triangleIndex
      .mul(GOLDEN_RATIO)
      .shiftRight(32 - BITS_PER_TURN)
      .toVar();
    Loop(
      { start: firstLane, end: rasterCount, type: "uint", update: laneStride },
      ({ i: texelIndex }) => {
        const x = firstTexel.x.add(texelIndex.mod(width)).toVar();
        const y = firstTexel.y.add(texelIndex.div(width)).toVar();
        const toCenter = vec2(x, y).add(0.5).sub(first.xy).toVar();
        const weights = vec3(1, 0, 0)
          .add(columnSteps.mul(toCenter.x))
          .add(rowSteps.mul(toCenter.y))
          .toVar();
        const smallestWeights = firstOffsets
          .add(weights.x)
          .min(secondOffsets.add(weights.y))
          .min(thirdOffsets.add(weights.z));
        const coveredPlaces = step(vec4(0), smallestWeights).toVar();
        const isTouched = coveredPlaces.dot(vec4(1)).greaterThan(0);
        const solidity = float(1).toVar();
        If(maskId.notEqual(0).and(isTouched), () => {
          const maskUv = firstUv
            .mul(weights.x)
            .add(secondUv.mul(weights.y))
            .add(thirdUv.mul(weights.z));
          solidity.assign(shadowMasks.sample(maskId, maskUv, mip));
        });
        const placeBits = uint(coveredPlaces.dot(vec4(1, 2, 4, 8)));
        const placePoints = placeBits.mul(PLACES_TO_POINTS);
        const solidPoints = getSolidPoints(solidity, pointTurn);
        const points = placePoints.bitAnd(solidPoints).toVar();
        const slicePosition = weights
          .dot(vec3(first.z, second.z, third.z))
          .clamp(nearest, farthest)
          .toVar();
        const isInPage = slicePosition
          .greaterThanEqual(0)
          .and(slicePosition.lessThan(1));
        If(isInPage.and(points.notEqual(0)), () => {
          const texel = getTexelIndex(slot, uvec2(x, y));
          cache.drawTexel(texel, slicePosition, points);
        });
      },
    );
  }, "void");
}

// xy -> texel of the stored page, its apron included
// z -> place in the page's slice
const getStoredPosition = Fn<[position: Node<"vec3">], Node<"vec3">>(
  ([position]) => {
    const texel = position.xy.mul(SHADOW_PAGE_TEXELS).add(SHADOW_PAGE_APRON);
    return vec3(texel, position.z);
  },
);

const getEdgeValue = Fn<
  [from: Node<"vec2">, to: Node<"vec2">, point: Node<"vec2">],
  Node<"float">
>(([from, to, point]) => {
  const edge = to.sub(from);
  const toPoint = point.sub(from);
  return edge.x.mul(toPoint.y).sub(edge.y.mul(toPoint.x));
});

// from the center of a texel to its four places
// no two share a row or a column, so edges fade evenly
const getPlaceOffsets = Fn<
  [columnStep: Node<"float">, rowStep: Node<"float">],
  Node<"vec4">
>(([columnStep, rowStep]) => {
  const columns = vec4(-3, -1, 1, 3).div(8);
  const rows = vec4(1, -3, 3, -1).div(8);
  return columns.mul(columnStep).add(rows.mul(rowStep));
});

// as many points in a row as the mask is solid, starting at the turn
const getSolidPoints = Fn<
  [solidity: Node<"float">, turn: Node<"uint">],
  Node<"uint">
>(([solidity, turn]) => {
  const count = uint(solidity.mul(POINTS_PER_TEXEL).add(0.5));
  const points = uint(1).shiftLeft(count).sub(1);
  return points.mul(REPEATED_POINTS).shiftRight(turn);
});
