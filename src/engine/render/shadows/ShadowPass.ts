import type { ComputeNode, Node, TextureNode } from "three/webgpu";
import { StorageBufferAttribute } from "three/webgpu";
import { Fn, If, float, mix, screenUV, uniform, vec4 } from "three/tsl";
import { atmosphere } from "../atmosphere/Atmosphere";
import { timeOfDay } from "../../environment/TimeOfDay";
import { assets } from "../../assets/Assets";
import type { DebugFolder } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import type { MainScenePass } from "../passes/MainScenePass";
import { renderDevice } from "../RenderDevice";
import { DynamicPageTouches } from "./layers/DynamicPageTouches";
import { ShadowLayer } from "./layers/ShadowLayer";
import { StaticPageInvalidation } from "./layers/StaticPageInvalidation";
import { ShadowPageRequests } from "./pages/pageRequests";
import { shadowClipmap } from "./pages/ShadowClipmap";
import { ShadowRasterizer } from "./raster/ShadowRasterizer";
import { ShadowFilter } from "./sampling/ShadowFilter";
import { ShadowSampler } from "./sampling/ShadowSampler";
import {
  SHADOW_DYNAMIC_CAPACITY,
  SHADOW_PAGE_COUNT,
  SHADOW_POOL_CAPACITY,
} from "./shadowConfig";
import {
  addShadowBindings,
  createShadowDebugLegends,
  createShadowDebugOutputs,
  isShadowDebugView,
} from "./shadowDebug";

const READBACK_INTERVAL_MS = 1000;

export class ShadowPass {
  readonly sampler;
  readonly stats = {
    needed: 0,
    capacity: SHADOW_POOL_CAPACITY,
    missing: 0,
    dynamic: 0,
    dynamicCapacity: SHADOW_DYNAMIC_CAPACITY,
    staticRendered: 0,
    dynamicTouched: 0,
    dynamicDropped: 0,
  };
  private readonly uShadowIntensity = uniform(0.8);
  private readonly uMaxSoftness = uniform(4.5);
  private readonly tableAttribute = createPageTable();
  private readonly requests;
  private readonly touches;
  private readonly staticLayer;
  private readonly dynamicLayer;
  private readonly invalidation;
  private readonly rasterizer;
  private readonly computeNodes: ComputeNode[] = [];
  private readonly terrainBounds = assets.resources.heightfield.shadowBounds;
  private hasSkippedFrame = true;
  private isShadowDebugActive = false;
  private isReadingStats = false;
  private nextReadbackTime = 0;
  private lastJumpRevision = -1;
  private lastMaxSoftness = -1;

  constructor(private readonly mainScenePass: MainScenePass) {
    const { depthTexture, softShadow } = mainScenePass;
    const { tableAttribute, uMaxSoftness } = this;
    const requests = new ShadowPageRequests(
      depthTexture,
      softShadow.value,
      uMaxSoftness,
    );
    const touches = new DynamicPageTouches(requests.bits);
    const staticLayer = new ShadowLayer(
      "static",
      tableAttribute,
      requests.bits,
    );
    const dynamicLayer = new ShadowLayer(
      "dynamic",
      tableAttribute,
      touches.bits,
    );
    const filter = new ShadowFilter(staticLayer, dynamicLayer, uMaxSoftness);
    this.requests = requests;
    this.touches = touches;
    this.staticLayer = staticLayer;
    this.dynamicLayer = dynamicLayer;
    this.invalidation = new StaticPageInvalidation(staticLayer);
    this.rasterizer = new ShadowRasterizer(staticLayer, dynamicLayer, touches);
    this.sampler = new ShadowSampler(
      mainScenePass,
      filter,
      staticLayer,
      dynamicLayer,
    );
  }

  warmup() {
    this.rasterizer.prepare();
  }

  dispose() {
    this.rasterizer.dispose();
    this.invalidation.dispose();
    this.staticLayer.dispose();
    this.dynamicLayer.dispose();
    this.touches.dispose();
    this.requests.dispose();
    this.tableAttribute.dispose();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    const color = sceneColor.sample(screenUV);
    return this.resolveShadows(color, screenUV);
  });

  render() {
    if (atmosphere.sunIntensity.value <= 0 && !this.isShadowDebugActive) {
      this.hasSkippedFrame = true;
      return;
    }
    const { jumpRevision } = timeOfDay;
    const hasTimeJumped = jumpRevision !== this.lastJumpRevision;
    this.lastJumpRevision = jumpRevision;
    const isForced = hasTimeJumped || this.hasSkippedFrame;
    const view = shadowClipmap.update(isForced);
    const { hasSunChanged } = view;
    const casters = this.rasterizer.sync(this.terrainBounds, hasSunChanged);
    const shouldInvalidateStatic =
      hasSunChanged || casters.hasStaticRangeChanged || this.hasSkippedFrame;
    if (shouldInvalidateStatic) this.staticLayer.invalidateAll();

    const maxSoftness = this.uMaxSoftness.value;
    const hasFilterChanged = this.lastMaxSoftness !== maxSoftness;
    this.lastMaxSoftness = maxSoftness;
    const shouldRequestPages =
      view.hasViewChanged ||
      hasSunChanged ||
      view.hasLevelBiasChanged ||
      hasFilterChanged ||
      casters.hasTopologyChanged ||
      casters.hasStaticMoved ||
      this.hasSkippedFrame;
    this.hasSkippedFrame = false;

    const { requests, invalidation, rasterizer, computeNodes } = this;
    computeNodes.length = 0;
    if (shouldRequestPages) {
      requests.update(shadowClipmap.drawingBufferSize);
      computeNodes.push(requests.resetNode, requests.requestNode);
    }
    const hasInvalidations = casters.invalidations.length > 0;
    if (shouldRequestPages || hasInvalidations || shouldInvalidateStatic) {
      invalidation.update(casters.invalidations);
      computeNodes.push(invalidation.node);
      this.staticLayer.collect(computeNodes);
      rasterizer.collectStatic(computeNodes);
    }
    computeNodes.push(this.touches.resetNode);
    rasterizer.collectDynamicBounds(computeNodes);
    this.dynamicLayer.invalidateAll();
    this.dynamicLayer.collect(computeNodes);
    rasterizer.collectDynamicWork(computeNodes);
    renderDevice.renderer.compute(computeNodes);
    this.refreshStatsOnInterval();
  }

  setDebugView(view: string) {
    this.isShadowDebugActive = isShadowDebugView(view);
  }

  addBindings(folder: DebugFolder) {
    addShadowBindings(folder, this.uShadowIntensity, this.sampler.filter);
    const { stats } = this;
    folder.addBinding(stats, "missing", { label: "Misses", readonly: true });
    folder.addBinding(stats, "staticRendered", {
      label: "Last redraw",
      readonly: true,
    });
    folder.addBinding(stats, "dynamicTouched", {
      label: "Dynamic touched",
      readonly: true,
    });
    folder.addBinding(stats, "dynamicDropped", {
      label: "Dynamic dropped",
      readonly: true,
    });
  }

  createDebugLegends() {
    return createShadowDebugLegends();
  }

  createDebugOutputs() {
    return createShadowDebugOutputs(this.sampler);
  }

  private refreshStatsOnInterval() {
    const isTooling = TOOLING_FLAGS.monitoring || TOOLING_FLAGS.debug;
    if (!isTooling || this.isReadingStats) return;
    const now = performance.now();
    if (now < this.nextReadbackTime) return;
    this.isReadingStats = true;
    this.nextReadbackTime = now + READBACK_INTERVAL_MS;
    this.refreshStats();
  }

  private async refreshStats() {
    const { renderer } = renderDevice;
    try {
      const [staticCounts, dynamicCounts] = await Promise.all([
        this.staticLayer.readCounterValues(renderer),
        this.dynamicLayer.readCounterValues(renderer),
      ]);
      const { stats } = this;
      stats.needed = staticCounts.needed;
      stats.missing = staticCounts.dropped;
      stats.staticRendered = staticCounts.drawn;
      stats.dynamic = dynamicCounts.drawn;
      stats.dynamicTouched = dynamicCounts.needed;
      stats.dynamicDropped = dynamicCounts.dropped;
    } finally {
      this.isReadingStats = false;
    }
  }

  private resolveShadows = Fn<
    [sceneColor: Node<"vec4">, uv: Node<"vec2">],
    Node<"vec4">
  >(([sceneColor, uv]) => {
    const result = sceneColor.toVar();
    If(atmosphere.sunIntensity.greaterThan(0), () => {
      const { sampler } = this;
      const depth = sampler.sampleDepth(uv).toVar();
      const receiver = sampler.getReceiver(uv, depth).toVar();
      const visibility = sampler.resolveVisibility(uv, depth, receiver);
      If(depth.lessThan(1), () => {
        const directSun = this.mainScenePass.directSun.sample(uv).rgb;
        const sunlightThroughClouds = atmosphere.sunlightThroughClouds(
          receiver.xyz,
        );
        const shadowVisibility = mix(
          float(1),
          visibility,
          this.uShadowIntensity,
        );
        const sunVisibility = shadowVisibility.mul(sunlightThroughClouds);
        const sunOcclusion = float(1).sub(sunVisibility);
        const occludedSun = vec4(directSun.mul(sunOcclusion), 0);
        result.assign(sceneColor.sub(occludedSun).max(0));
      });
    });
    return result;
  });
}

const createPageTable = () => {
  const attribute = new StorageBufferAttribute(
    new Uint32Array(SHADOW_PAGE_COUNT),
    1,
  );
  attribute.name = "Shadow page table";
  return attribute;
};
