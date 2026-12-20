import { MathUtils } from "three";
import type { ComputeNode, Node, TextureNode } from "three/webgpu";
import {
  Fn,
  If,
  cameraPosition,
  float,
  mix,
  screenUV,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { timeOfDay } from "../../environment/TimeOfDay";
import { assets } from "../../assets/Assets";
import type { DebugFolder } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { atmosphere } from "../atmosphere/Atmosphere";
import type { MainScenePass } from "../passes/MainScenePass";
import { renderDevice } from "../RenderDevice";
import { shadowClipmap } from "./pages/ShadowClipmap";
import { ShadowPageCache } from "./pages/ShadowPageCache";
import { ShadowPageRequests } from "./pages/ShadowPageRequests";
import { ShadowRasterizer } from "./raster/ShadowRasterizer";
import { ShadowPenumbra } from "./sampling/ShadowPenumbra";
import { ShadowSampler } from "./sampling/ShadowSampler";
import { SHADOW_POOL_CAPACITY } from "./shadowConfig";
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
    capacity: SHADOW_POOL_CAPACITY - 1,
    dynamic: 0,
  };
  private readonly uShadowIntensity = uniform(0.8);
  private readonly uLightRadius = uniform(
    MathUtils.degToRad(LIGHT_SIZE_DEGREES) / 2,
  );
  private readonly settings = { lightSize: LIGHT_SIZE_DEGREES };
  private readonly requests;
  private readonly cache;
  private readonly rasterizer;
  private readonly computeNodes: ComputeNode[] = [];
  private readonly terrainBounds = assets.resources.heightfield.shadowBounds;
  private hasSkippedFrame = true;
  private isShadowDebugActive = false;
  private isReadingStats = false;
  private nextReadbackTime = 0;
  private lastJumpRevision = -1;

  constructor(private readonly mainScenePass: MainScenePass) {
    const requests = new ShadowPageRequests(mainScenePass.depth.value);
    const cache = new ShadowPageCache(requests);
    const sampler = new ShadowSampler(mainScenePass, cache);
    this.requests = requests;
    this.cache = cache;
    this.rasterizer = new ShadowRasterizer(cache, requests);
    this.sampler = sampler;
    this.penumbra = new ShadowPenumbra(
      mainScenePass,
      sampler,
      this.uLightRadius,
    );
  }

  warmup() {
    this.rasterizer.prepare();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    const color = sceneColor.sample(screenUV);
    return this.resolveShadows(color, screenUV);
  });

  // 1 -> lit
  // 0 -> shadowed
  sample(position: Node<"vec3">, viewDistance: Node<"float">) {
    return this.sampler.sample(position, viewDistance);
  }

  // 1 -> full sun
  // 0 -> shadowed by casters or clouds
  sampleSunlight = Fn<[world: Node<"vec3">], Node<"float">>(([world]) => {
    const viewDistance = world.distance(cameraPosition);
    const shadow = this.sampler.sampleSoft(world, viewDistance);
    return this.getSunVisibility(shadow, world);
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
    const { staticLayer, dynamicLayer } = this.cache;
    if (shouldInvalidateStatic) staticLayer.invalidateAll();

    const shouldRequestPages =
      view.hasViewChanged ||
      hasSunChanged ||
      view.hasLevelBiasChanged ||
      casters.hasTopologyChanged ||
      casters.hasStaticMoved ||
      this.hasSkippedFrame;
    this.hasSkippedFrame = false;

    const { requests, cache, rasterizer, computeNodes } = this;
    computeNodes.length = 0;
    if (shouldRequestPages) {
      requests.update(shadowClipmap.drawingBufferSize);
      computeNodes.push(requests.resetNode, requests.requestNode);
    }
    const hasInvalidations = casters.invalidations.length > 0;
    if (shouldRequestPages || hasInvalidations || shouldInvalidateStatic) {
      cache.updateInvalidations(casters.invalidations);
      computeNodes.push(cache.invalidationNode);
      staticLayer.collect(computeNodes);
      rasterizer.collectStatic(computeNodes);
    }
    computeNodes.push(requests.dynamicResetNode);
    rasterizer.collectDynamicBounds(computeNodes);
    dynamicLayer.invalidateAll();
    dynamicLayer.collect(computeNodes);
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
    return createShadowDebugOutputs(this.sampler, this.cache, this.penumbra);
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
    try {
      const counts = await this.cache.readStats(renderDevice.renderer);
      this.stats.needed = counts.needed;
      this.stats.dynamic = counts.dynamic;
    } finally {
      this.isReadingStats = false;
    }
  }

  private getSunVisibility = Fn<
    [visibility: Node<"float">, world: Node<"vec3">],
    Node<"float">
  >(([visibility, world]) => {
    const shadowVisibility = mix(float(1), visibility, this.uShadowIntensity);
    return shadowVisibility.mul(atmosphere.sunlightThroughClouds(world));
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
      const directSun = this.mainScenePass.directSun.sample(uv).rgb.toVar();
      // surfaces that left no sun here have nothing to darken
      const hasDirectSun = directSun.dot(vec3(1)).greaterThan(0);
      If(depth.lessThan(1).and(hasDirectSun), () => {
        const visibility = this.penumbra.sampleVisibility(receiver);
        const sunVisibility = this.getSunVisibility(visibility, receiver.xyz);
        const sunOcclusion = float(1).sub(sunVisibility);
        const occludedSun = vec4(directSun.mul(sunOcclusion), 0);
        result.assign(sceneColor.sub(occludedSun).max(0));
      });
    });
    return result;
  });
}
