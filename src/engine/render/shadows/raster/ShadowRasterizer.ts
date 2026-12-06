import type { Box3, Vector3 } from "three";
import type { ComputeNode, Node, UniformNode } from "three/webgpu";
import { ShadowCasterBucket } from "../casters/ShadowCasterBucket";
import type { CasterEntry, ShadowCasters } from "../casters/ShadowCasters";
import { prepareBucketContent } from "../casters/bucketContent";
import type { ShadowLightBasis } from "../pages/ShadowClipmap";
import type { ShadowPages } from "../pages/ShadowPages";
import { SHADOW_DYNAMIC_CAPACITY, SHADOW_POOL_CAPACITY } from "../shadowConfig";
import { createRasterNode } from "./rasterizeClusters";
import { ShadowPool } from "./ShadowPool";
import { RasterWorkQueue } from "./RasterWorkQueue";

type Projection = {
  lightBasis: ShadowLightBasis;
  cameraPosition: Node<"vec3">;
  sunDirection: UniformNode<"vec3", Vector3>;
};
type RasterBucket = {
  casters: CasterEntry[];
  topologyVersions: number[];
  bucket: ShadowCasterBucket;
  raster: ComputeNode;
};

export class ShadowRasterizer {
  readonly staticPool: ShadowPool;
  readonly dynamicPool: ShadowPool;
  private readonly queue = new RasterWorkQueue();
  private readonly staticBuckets = new Map<string, RasterBucket>();
  private readonly dynamicBuckets = new Map<string, RasterBucket>();
  private readonly resetWork = this.queue.reset();

  constructor(
    private readonly casters: ShadowCasters,
    private readonly pages: ShadowPages,
    private readonly projection: Projection,
  ) {
    this.staticPool = new ShadowPool(
      SHADOW_POOL_CAPACITY,
      pages.allocatedJobs,
      "Shadow static",
    );
    this.dynamicPool = new ShadowPool(
      SHADOW_DYNAMIC_CAPACITY,
      pages.dynamicJobs,
      "Shadow dynamic",
    );
  }

  prepare() {
    this.casters.prepare();
    this.updateBuckets();
  }

  sync(terrainBounds: Box3, hasSunChanged: boolean) {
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
    const staticGroups = new Map<string, CasterEntry[]>();
    const dynamicGroups = new Map<string, CasterEntry[]>();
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
      "Shadow static",
    );
    this.syncBuckets(
      this.dynamicBuckets,
      dynamicGroups,
      this.dynamicPool,
      "Shadow dynamic",
    );
  }

  private syncBuckets(
    buckets: Map<string, RasterBucket>,
    groups: Map<string, CasterEntry[]>,
    pool: ShadowPool,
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
      const bucket = new ShadowCasterBucket(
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
        this.queue.attribute,
        label,
      );
      buckets.set(key, { casters, topologyVersions, bucket, raster });
      existing?.raster.dispose();
      existing?.bucket.dispose();
    }
  }

  private syncDepthRange(
    pool: ShadowPool,
    terrain: Box3,
    direction: Vector3,
    kind: CasterEntry["type"],
    canShrink: boolean,
  ) {
    const { x, y, z } = direction;
    const terrainMin = terrain.min;
    const terrainMax = terrain.max;
    let minimum =
      (x >= 0 ? terrainMin.x : terrainMax.x) * x +
      (y >= 0 ? terrainMin.y : terrainMax.y) * y +
      (z >= 0 ? terrainMin.z : terrainMax.z) * z;
    let maximum =
      (x >= 0 ? terrainMax.x : terrainMin.x) * x +
      (y >= 0 ? terrainMax.y : terrainMin.y) * y +
      (z >= 0 ? terrainMax.z : terrainMin.z) * z;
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
