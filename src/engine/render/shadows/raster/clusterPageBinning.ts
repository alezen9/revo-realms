import type { Node, StorageBufferNode } from "three/webgpu";
import {
  Fn,
  If,
  instanceIndex,
  Loop,
  uint,
  uvec2,
  uvec4,
  vec2,
} from "three/tsl";
import {
  getPageCoordinate,
  getPageKey,
  getPageSize,
  getWindowCenter,
  type ShadowLightBasis,
} from "../pages/ShadowClipmap";
import type { ShadowJobSource, ShadowPages } from "../pages/ShadowPages";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_GRID_SIZE,
  SHADOW_PAGES_PER_LEVEL,
} from "../shadowConfig";
import type { RasterWorkQueue } from "./RasterWorkQueue";

const getClippedRectangle = Fn<
  [bounds: Node<"vec4">, center: Node<"uvec2">, pageSize: Node<"float">],
  Node<"uvec4">
>(([bounds, center, pageSize]) => {
  const minimum = vec2(getPageCoordinate(bounds.xy.div(pageSize))).max(
    vec2(center.sub(SHADOW_PAGE_GRID_SIZE / 2)),
  );
  const maximum = vec2(getPageCoordinate(bounds.zw.div(pageSize))).min(
    vec2(center.add(SHADOW_PAGE_GRID_SIZE / 2 - 1)),
  );
  return uvec4(uvec2(minimum), uvec2(maximum));
});

const getRectangleArea = Fn<[rectangle: Node<"uvec4">], Node<"uint">>(
  ([rectangle]) => {
    const isNonempty = rectangle.z
      .greaterThanEqual(rectangle.x)
      .and(rectangle.w.greaterThanEqual(rectangle.y));
    const size = rectangle.zw.sub(rectangle.xy).add(1);
    return isNonempty.select(size.x.mul(size.y), uint(0));
  },
);

type ClusterQuery = [
  bounds: Node<"vec4">,
  cameraPosition: Node<"vec3">,
  lightBasis: ShadowLightBasis,
];

const countClusterPages = Fn<ClusterQuery, Node<"uint">>(
  ([bounds, cameraPosition, lightBasis]) => {
    const count = uint(0).toVar();
    Loop(
      { start: 0, end: SHADOW_LEVEL_COUNT, type: "uint" },
      ({ i: clipmapIndex }) => {
        const center = getWindowCenter(
          cameraPosition,
          lightBasis,
          clipmapIndex,
        );
        const rectangle = getClippedRectangle(
          bounds,
          center,
          getPageSize(clipmapIndex),
        ).toVar();
        count.addAssign(getRectangleArea(rectangle));
      },
    );
    return count;
  },
);

type PageVisitor = {
  visit: (clipmapIndex: Node<"uint">, coordinate: Node<"uvec2">) => void;
};

const visitClusterPages = Fn<[...ClusterQuery, visit: PageVisitor], void>(
  ([bounds, cameraPosition, lightBasis, { visit }]) => {
    Loop(
      { start: 0, end: SHADOW_LEVEL_COUNT, type: "uint" },
      ({ i: clipmapIndex }) => {
        const level = clipmapIndex.toVar();
        const center = getWindowCenter(cameraPosition, lightBasis, level);
        const rectangle = getClippedRectangle(
          bounds,
          center,
          getPageSize(level),
        ).toVar();
        const pageCount = getRectangleArea(rectangle).toVar();
        If(pageCount.greaterThan(0), () => {
          const width = rectangle.z.sub(rectangle.x).add(1).toVar();
          Loop(
            { start: 0, end: pageCount, type: "uint" },
            ({ i: pageIndex }) => {
              const offset = uvec2(pageIndex.mod(width), pageIndex.div(width));
              visit(level, rectangle.xy.add(offset));
            },
          );
        });
      },
    );
  },
  "void",
);

export type ClusterBinSource = {
  lightBasis: ShadowLightBasis;
  cameraPosition: Node<"vec3">;
  pages: ShadowPages;
  jobs: ShadowJobSource;
  queue: RasterWorkQueue;
  clusterBounds: StorageBufferNode<"vec4">;
  pageJobs: StorageBufferNode<"uvec4">;
  isDynamic: boolean;
};

const hasPageOverlap = Fn<
  [bounds: Node<"vec4">, job: Node<"uvec4">],
  Node<"bool">
>(([bounds, job]) => {
  const size = getPageSize(job.x.div(SHADOW_PAGES_PER_LEVEL));
  const first = getPageCoordinate(bounds.xy.div(size));
  const last = getPageCoordinate(bounds.zw.div(size));
  return job.z
    .greaterThanEqual(first.x)
    .and(job.w.greaterThanEqual(first.y))
    .and(job.z.lessThanEqual(last.x))
    .and(job.w.lessThanEqual(last.y));
});

export const markClusterPages = Fn<[source: ClusterBinSource], void>(
  ([{ cameraPosition, lightBasis, pages, clusterBounds }]) => {
    const bounds = clusterBounds.element(instanceIndex).toVar();
    visitClusterPages(bounds, cameraPosition, lightBasis, {
      visit: (clipmapIndex, coordinate) => {
        pages.markDynamicPage(getPageKey(clipmapIndex, coordinate), coordinate);
      },
    });
  },
);

export const binClusterPages = Fn<
  [source: ClusterBinSource, firstCluster: Node<"uint">],
  void
>(
  ([
    {
      cameraPosition,
      lightBasis,
      pages,
      jobs,
      queue,
      clusterBounds,
      pageJobs,
      isDynamic,
    },
    firstCluster,
  ]) => {
    const count = jobs.count.toVar();
    const cluster = firstCluster.add(instanceIndex).toVar();
    If(count.greaterThan(0), () => {
      const bounds = clusterBounds.element(cluster).toVar();
      const pageCount = countClusterPages(bounds, cameraPosition, lightBasis);
      If(pageCount.lessThan(count), () => {
        visitClusterPages(bounds, cameraPosition, lightBasis, {
          visit: (clipmapIndex, coordinate) => {
            const key = getPageKey(clipmapIndex, coordinate);
            const jobPlusOne = pages
              .findRasterJob(key, coordinate, isDynamic)
              .toVar();
            If(jobPlusOne.greaterThan(0), () => {
              const jobIndex = jobPlusOne.sub(1).toVar();
              const job = pageJobs.element(jobIndex.add(jobs.offset)).toVar();
              If(
                job.x
                  .equal(key)
                  .and(job.z.equal(coordinate.x))
                  .and(job.w.equal(coordinate.y)),
                () => {
                  queue.enqueue(jobIndex, cluster);
                },
              );
            });
          },
        });
      }).Else(() => {
        Loop({ start: 0, end: count, type: "uint" }, ({ i: job }) => {
          If(
            hasPageOverlap(bounds, pageJobs.element(job.add(jobs.offset))),
            () => {
              queue.enqueue(job, cluster);
            },
          );
        });
      });
    });
  },
);
