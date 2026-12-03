import type { Vector3 } from "three";
import type { ComputeNode, Node, UniformNode } from "three/webgpu";
import { realmConfig } from "../../../entities/realmConfig";
import { VSMCasterBucket } from "../casters/VSMCasterBucket";
import type { VSMCaster, VSMCasters } from "../casters/VSMCasters";
import { prepareBucketContent } from "../casters/vsmBucketContent";
import type { VSMLightBasis } from "../pages/VSMClipmap";
import type { VSMPages } from "../pages/VSMPages";
import { VSM_DYNAMIC_CAPACITY, VSM_POOL_CAPACITY } from "../vsmConfig";
import { createRasterNode } from "./rasterizeClusters";
import { VSMDepthPool } from "./VSMDepthPool";
import { VSMWorkQueue } from "./VSMWorkQueue";

type Projection = {
  lightBasis: VSMLightBasis;
  cameraPosition: Node<"vec3">;
  sunDirection: UniformNode<"vec3", Vector3>;
};
type RasterBucket = {
  casters: VSMCaster[];
  topologyVersions: number[];
  bucket: VSMCasterBucket;
  raster: ComputeNode;
};
type TerrainBounds = { min: number; max: number };

export class VSMRasterizer {
  readonly staticPool: VSMDepthPool;
  readonly dynamicPool: VSMDepthPool;
  private readonly queue = new VSMWorkQueue();
  private readonly staticBuckets = new Map<string, RasterBucket>();
  private readonly dynamicBuckets = new Map<string, RasterBucket>();
  private readonly resetWork = this.queue.reset();

  constructor(
    private readonly casters: VSMCasters,
    private readonly pages: VSMPages,
    private readonly projection: Projection,
  ) {
    this.staticPool = new VSMDepthPool(
      VSM_POOL_CAPACITY,
      pages.allocatedJobs,
      "VSM static",
    );
    this.dynamicPool = new VSMDepthPool(
      VSM_DYNAMIC_CAPACITY,
      pages.dynamicJobs,
      "VSM dynamic",
    );
  }

  prepare() {
    this.casters.prepare();
    this.updateBuckets();
  }

  sync(terrainBounds: TerrainBounds, hasSunChanged: boolean) {
    const changes = this.casters.sync();
    if (changes.hasStaticGeometryChanged || changes.hasDynamicRosterChanged)
      this.updateBuckets();
    for (const { bucket } of this.staticBuckets.values())
      bucket.syncMatrices(hasSunChanged);
    for (const { bucket } of this.dynamicBuckets.values())
      bucket.syncMatrices(hasSunChanged);
    const direction = this.projection.sunDirection.value;
    const hasStaticDepthRangeChanged = this.syncDepthRange(
      this.staticPool,
      terrainBounds,
      direction,
      "static",
      hasSunChanged,
    );
    this.syncDepthRange(
      this.dynamicPool,
      terrainBounds,
      direction,
      "dynamic",
      true,
    );
    return { ...changes, hasStaticDepthRangeChanged };
  }

  collectStaticNodes(nodes: ComputeNode[]) {
    this.staticPool.collectClear(nodes);
    for (const { bucket, raster } of this.staticBuckets.values()) {
      bucket.collectBounds(nodes, false);
      bucket.collectWork(nodes, this.resetWork, raster);
    }
  }

  collectDynamicBoundsNodes(nodes: ComputeNode[]) {
    for (const { bucket } of this.dynamicBuckets.values())
      bucket.collectBounds(nodes, true);
  }

  collectDynamicRasterNodes(nodes: ComputeNode[]) {
    this.dynamicPool.collectClear(nodes);
    for (const { bucket, raster } of this.dynamicBuckets.values()) {
      bucket.collectWork(nodes, this.resetWork, raster);
    }
  }

  dispose() {
    for (const buckets of [this.staticBuckets, this.dynamicBuckets]) {
      for (const { bucket, raster } of buckets.values()) {
        raster.dispose();
        bucket.dispose();
      }
      buckets.clear();
    }
    this.resetWork.dispose();
    this.queue.dispose();
    this.staticPool.dispose();
    this.dynamicPool.dispose();
  }

  private updateBuckets() {
    const staticGroups = new Map<string, VSMCaster[]>();
    const dynamicGroups = new Map<string, VSMCaster[]>();
    for (const caster of this.casters.casters) {
      const groups = caster.type === "static" ? staticGroups : dynamicGroups;
      const key = caster.positionNode ? caster.mesh.uuid : "shared";
      const group = groups.get(key);
      if (group) group.push(caster);
      else groups.set(key, [caster]);
    }
    this.syncBuckets(
      this.staticBuckets,
      staticGroups,
      this.staticPool,
      "VSM static",
    );
    this.syncBuckets(
      this.dynamicBuckets,
      dynamicGroups,
      this.dynamicPool,
      "VSM dynamic",
    );
  }

  private syncBuckets(
    buckets: Map<string, RasterBucket>,
    groups: Map<string, VSMCaster[]>,
    pool: VSMDepthPool,
    label: string,
  ) {
    const { lightBasis, cameraPosition, sunDirection } = this.projection;
    for (const [key, { bucket, raster }] of buckets) {
      if (groups.has(key)) continue;
      raster.dispose();
      bucket.dispose();
      buckets.delete(key);
    }
    for (const [key, casters] of groups) {
      const existing = buckets.get(key);
      const topologyVersions = casters.map(
        ({ topologyVersion }) => topologyVersion,
      );
      if (
        existing &&
        casters.length === existing.casters.length &&
        casters.every(
          (caster, index) =>
            caster === existing.casters[index] &&
            topologyVersions[index] === existing.topologyVersions[index],
        )
      )
        continue;
      const content = prepareBucketContent(casters);
      if (existing?.bucket.setContent(content)) {
        existing.casters = casters;
        existing.topologyVersions = topologyVersions;
        continue;
      }
      const bucket = new VSMCasterBucket(
        {
          lightBasis,
          cameraPosition,
          pages: this.pages,
          jobs: pool.jobs,
          queue: this.queue,
          label,
        },
        casters[0],
        content.masks,
        content,
      );
      const raster = createRasterNode(
        bucket,
        pool,
        lightBasis,
        sunDirection,
        label,
      );
      buckets.set(key, { casters, topologyVersions, bucket, raster });
      existing?.raster.dispose();
      existing?.bucket.dispose();
    }
  }

  private syncDepthRange(
    pool: VSMDepthPool,
    terrain: TerrainBounds,
    direction: Vector3,
    kind: VSMCaster["type"],
    canShrink: boolean,
  ) {
    const { x, y, z } = direction;
    const terrainRadius = realmConfig.OUTER_HALF_MAP_SIZE;
    const horizontalExtent = terrainRadius * (Math.abs(x) + Math.abs(z));
    const terrainLow = (terrain.min - 8) * y;
    const terrainHigh = (terrain.max + 64) * y;
    let minimum = Math.min(terrainLow, terrainHigh) - horizontalExtent;
    let maximum = Math.max(terrainLow, terrainHigh) + horizontalExtent;
    let biasedMaximum = maximum;
    for (const caster of this.casters.casters) {
      if (caster.type !== kind || caster.bounds.isEmpty()) continue;
      const { min, max } = caster.bounds;
      const near =
        (x >= 0 ? min.x : max.x) * x +
        (y >= 0 ? min.y : max.y) * y +
        (z >= 0 ? min.z : max.z) * z;
      const far =
        (x >= 0 ? max.x : min.x) * x +
        (y >= 0 ? max.y : min.y) * y +
        (z >= 0 ? max.z : min.z) * z;
      minimum = Math.min(minimum, near);
      maximum = Math.max(maximum, far);
      biasedMaximum = Math.max(biasedMaximum, far + caster.depthBias);
    }
    minimum = Math.floor(minimum);
    maximum = Math.max(Math.ceil(maximum) + 1, Math.floor(biasedMaximum) + 1);
    if (!canShrink) {
      minimum = Math.min(minimum, pool.minimumDistance.value);
      maximum = Math.max(maximum, pool.maximumDistance.value);
    }
    const hasChanged =
      pool.minimumDistance.value !== minimum ||
      pool.maximumDistance.value !== maximum;
    pool.minimumDistance.value = minimum;
    pool.maximumDistance.value = maximum;
    return hasChanged;
  }
}
