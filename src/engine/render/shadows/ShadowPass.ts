import { MathUtils } from "three";
import {
  type ComputeNode,
  type Node,
  type TextureNode,
  StorageBufferAttribute,
} from "three/webgpu";
import { Fn, If, float, mix, screenUV, uniform, vec2, vec4 } from "three/tsl";
import { timeOfDay } from "../../environment/TimeOfDay";
import { assets } from "../../assets/Assets";
import type { DebugFolder } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { atmosphere } from "../atmosphere/Atmosphere";
import type { MainScenePass } from "../passes/MainScenePass";
import { renderDevice } from "../RenderDevice";
import {
  DynamicPageTouches,
  StaticPageInvalidation,
} from "./pages/pageInvalidation";
import { createDepthPool } from "./pages/ShadowPagePool";
import { ShadowPageCache } from "./pages/ShadowPageCache";
import { ShadowPageRequests } from "./pages/pageRequests";
import { shadowClipmap } from "./pages/ShadowClipmap";
import { ShadowRasterizer } from "./raster/ShadowRasterizer";
import { ShadowFilter } from "./sampling/ShadowFilter";
import { ShadowPenumbraBlur } from "./sampling/ShadowPenumbraBlur";
import { getReceiverSlope } from "./sampling/shadowReceiver";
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
const LIGHT_SIZE_DEGREES = 1;

export class ShadowPass {
  readonly sampler;
  readonly penumbra;
  readonly stats = {
    needed: 0,
    capacity: SHADOW_POOL_CAPACITY,
    dynamic: 0,
    dynamicCapacity: SHADOW_DYNAMIC_CAPACITY,
  };
  private readonly uShadowIntensity = uniform(0.8);
  private readonly uLightRadius = uniform(
    MathUtils.degToRad(LIGHT_SIZE_DEGREES) / 2,
  );
  private readonly settings = { lightSize: LIGHT_SIZE_DEGREES };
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

  constructor(private readonly mainScenePass: MainScenePass) {
    const { depth, softShadow } = mainScenePass;
    const { tableAttribute } = this;
    const requests = new ShadowPageRequests(depth.value, softShadow.value);
    const touches = new DynamicPageTouches(requests.bits);
    const pool = createDepthPool();
    const staticLayer = new ShadowPageCache(
      "static",
      pool,
      tableAttribute,
      requests.bits,
    );
    const dynamicLayer = new ShadowPageCache(
      "dynamic",
      pool,
      tableAttribute,
      touches.bits,
    );
    const filter = new ShadowFilter(staticLayer);
    this.requests = requests;
    this.touches = touches;
    this.staticLayer = staticLayer;
    this.dynamicLayer = dynamicLayer;
    this.invalidation = new StaticPageInvalidation(staticLayer);
    this.rasterizer = new ShadowRasterizer(staticLayer, dynamicLayer, touches);
    this.sampler = new ShadowSampler(mainScenePass, filter, staticLayer);
    this.penumbra = new ShadowPenumbraBlur(
      this.sharpShadow(),
      this.sampler.getSoftness(screenUV),
    );
  }

  warmup() {
    this.rasterizer.prepare();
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

    const shouldRequestPages =
      view.hasViewChanged ||
      hasSunChanged ||
      view.hasLevelBiasChanged ||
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
    this.penumbra.render();
    this.refreshStatsOnInterval();
  }

  setDebugView(view: string) {
    this.isShadowDebugActive = isShadowDebugView(view);
  }

  addBindings(folder: DebugFolder) {
    addShadowBindings(folder, this.uShadowIntensity);
    folder
      .addBinding(this.settings, "lightSize", {
        label: "Light size (degrees)",
        min: 0,
        max: 5,
        step: 0.01,
      })
      .on("change", ({ value }) => {
        this.uLightRadius.value = MathUtils.degToRad(value) / 2;
      });
  }

  createDebugLegends() {
    return createShadowDebugLegends();
  }

  createDebugOutputs() {
    return createShadowDebugOutputs(this.sampler, this.penumbra);
  }

  private refreshStatsOnInterval() {
    if (!TOOLING_FLAGS.monitoring || this.isReadingStats) return;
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
      stats.dynamic = dynamicCounts.drawn;
    } finally {
      this.isReadingStats = false;
    }
  }

  // x -> sharp visibility
  // y -> penumbra radius in meters
  // z -> view distance
  // w -> 1 when shadowed
  private sharpShadow = Fn(() => {
    const { sampler } = this;
    const depth = sampler.sampleDepth(screenUV).toVar();
    const receiver = sampler.getReceiver(screenUV, depth).toVar();
    const shadow = vec2(1, 0).toVar();
    If(depth.lessThan(1), () => {
      const slope = getReceiverSlope(receiver.xyz).toVar();
      shadow.assign(
        sampler.resolveVisibility(screenUV, depth, receiver, slope),
      );
    });
    const radius = shadow.y.mul(this.uLightRadius);
    const isShadowed = float(shadow.x.lessThan(0.5));
    return vec4(shadow.x, radius, receiver.w, isShadowed);
  });

  private resolveShadows = Fn<
    [sceneColor: Node<"vec4">, uv: Node<"vec2">],
    Node<"vec4">
  >(([sceneColor, uv]) => {
    const result = sceneColor.toVar();
    If(atmosphere.sunIntensity.greaterThan(0), () => {
      const { sampler } = this;
      const depth = sampler.sampleDepth(uv).toVar();
      const receiver = sampler.getReceiver(uv, depth).toVar();
      If(depth.lessThan(1), () => {
        const directSun = this.mainScenePass.directSun.sample(uv).rgb;
        const visibility = this.penumbra.sampleVisibility();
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
