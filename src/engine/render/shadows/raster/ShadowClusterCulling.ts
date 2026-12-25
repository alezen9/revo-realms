import type { Node } from "three/webgpu";
import {
  any,
  atomicLoad,
  atomicOr,
  Break,
  countTrailingZeros,
  Fn,
  If,
  localId,
  Loop,
  uint,
  uvec4,
  uvec3,
  vec3,
} from "three/tsl";
import {
  getBoxReachInPages,
  getColumn,
  getFirstPage,
  getLastPage,
  getPageKey,
  getPagePosition,
  getSliceBits,
} from "../pages/ShadowClipmap";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_PAGES_ACROSS_LEVEL,
} from "../shadowConfig";
import type { ShadowRasterQueue } from "./ShadowRasterQueue";

const LANES_PER_LEVEL = 6;
const POINTS_ACROSS_TEXEL = 4;
const POINTS_ACROSS_PAGE = SHADOW_PAGE_TEXELS * POINTS_ACROSS_TEXEL;
const POINTS_PER_PAGE = vec3(
  POINTS_ACROSS_PAGE,
  POINTS_ACROSS_PAGE,
  POINTS_ACROSS_TEXEL,
);
export const CULL_WORKGROUP_SIZE = SHADOW_LEVEL_COUNT * LANES_PER_LEVEL;

export class ShadowClusterCulling {
  constructor(
    private readonly queue: ShadowRasterQueue,
    private readonly cache: ShadowPageCache,
  ) {}

  markMoved = Fn<
    [
      center: Node<"vec3">,
      halfSize: Node<"vec3">,
      oldCenter: Node<"vec3">,
      oldHalfSize: Node<"vec3">,
    ],
    void
  >(([center, halfSize, oldCenter, oldHalfSize]) => {
    const level = localId.x.div(LANES_PER_LEVEL).toVar();
    const boxCenter = getPagePosition(center, level).toVar();
    const boxReach = getBoxReachInPages(halfSize, level).toVar();
    const oldBoxCenter = getPagePosition(oldCenter, level).toVar();
    const oldBoxReach = getBoxReachInPages(oldHalfSize, level).toVar();
    const start = boxCenter.sub(boxReach).toVar();
    const end = boxCenter.add(boxReach).toVar();
    const oldStart = oldBoxCenter.sub(oldBoxReach).toVar();
    const oldEnd = oldBoxCenter.add(oldBoxReach).toVar();
    const hasStartMoved = any(getPoint(start).notEqual(getPoint(oldStart)));
    const hasEndMoved = any(getPoint(end).notEqual(getPoint(oldEnd)));
    If(hasStartMoved.or(hasEndMoved), () => {
      this.markChanged(oldStart, oldEnd, level);
      this.markChanged(start, end, level);
    });
  }, "void");

  private markChanged = Fn<
    [start: Node<"vec3">, end: Node<"vec3">, level: Node<"uint">],
    void
  >(([start, end, level]) => {
    const { changedPages } = this.cache;
    const lane = localId.x.mod(LANES_PER_LEVEL);
    const range = getPageRange(start, end, level).toVar();
    const slices = range.w;
    Loop(
      {
        start: lane,
        end: range.z,
        type: "uint",
        update: LANES_PER_LEVEL,
      },
      ({ i }) => {
        const column = getGridColumn(range, level, i);
        atomicOr(changedPages.element(column), slices);
      },
    );
  }, "void");

  markDrawn = Fn<[center: Node<"vec3">, halfSize: Node<"vec3">], void>(
    ([center, halfSize]) => {
      const level = localId.x.div(LANES_PER_LEVEL).toVar();
      const lane = localId.x.mod(LANES_PER_LEVEL);
      const range = getClusterRange(center, halfSize, level).toVar();
      Loop(
        {
          start: lane,
          end: range.z,
          type: "uint",
          update: LANES_PER_LEVEL,
        },
        ({ i }) => {
          const column = getGridColumn(range, level, i).toVar();
          this.cache.requestDraw(column, range.w);
        },
      );
    },
    "void",
  );

  cull = Fn<
    [center: Node<"vec3">, halfSize: Node<"vec3">, cluster: Node<"uint">],
    void
  >(([center, halfSize, cluster]) => {
    const { drawnPages } = this.cache;
    const level = localId.x.div(LANES_PER_LEVEL).toVar();
    const lane = localId.x.mod(LANES_PER_LEVEL);
    const range = getClusterRange(center, halfSize, level).toVar();
    const slices = range.w;
    Loop(
      {
        start: lane,
        end: range.z,
        type: "uint",
        update: LANES_PER_LEVEL,
      },
      ({ i }) => {
        const column = getGridColumn(range, level, i).toVar();
        const drawn = atomicLoad(drawnPages.element(column));
        const pages = drawn.bitAnd(slices).toVar();
        Loop(() => {
          If(pages.equal(0), () => {
            Break();
          });
          const slice = uint(0).toVar();
          slice.assign(countTrailingZeros(pages));
          const key = getPageKey(column, slice);
          this.queue.add(this.cache.getSlot(key), cluster);
          pages.assign(pages.bitAnd(pages.sub(1)));
        });
      },
    );
  }, "void");
}

const getPoint = Fn<[pagePosition: Node<"vec3">], Node<"vec3">>(
  ([pagePosition]) => pagePosition.mul(POINTS_PER_PAGE).floor(),
);

const getClusterRange = Fn<
  [center: Node<"vec3">, halfSize: Node<"vec3">, level: Node<"uint">],
  Node<"uvec4">
>(([center, halfSize, level]) => {
  const boxCenter = getPagePosition(center, level).toVar();
  const boxReach = getBoxReachInPages(halfSize, level).toVar();
  return getPageRange(boxCenter.sub(boxReach), boxCenter.add(boxReach), level);
});

// x -> first column
// y -> columns per row
// z -> column count
// w -> slice mask
const getPageRange = Fn<
  [start: Node<"vec3">, end: Node<"vec3">, level: Node<"uint">],
  Node<"uvec4">
>(([start, end, level]) => {
  const first = getFirstPage(start, level).toVar();
  const last = getLastPage(end, level).toVar();
  const isOutside = last.x
    .lessThan(first.x)
    .or(last.y.lessThan(first.y))
    .or(last.z.lessThan(first.z));
  const grid = last.xy.sub(first.xy).add(1);
  const count = isOutside.select(uint(0), grid.x.mul(grid.y));
  const slices = getSliceBits(first.z, last.z);
  return uvec4(getColumn(first, level), grid.x, count, slices);
});

const getGridColumn = Fn<
  [range: Node<"uvec4">, level: Node<"uint">, index: Node<"uint">],
  Node<"uint">
>(([range, level, index]) => {
  const firstColumn = range.x;
  const width = range.y;
  const x = firstColumn.add(index.mod(width));
  const y = firstColumn.div(SHADOW_PAGES_ACROSS_LEVEL).add(index.div(width));
  return getColumn(uvec3(x, y, 0), level);
});
