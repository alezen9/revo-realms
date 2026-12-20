import { MathUtils } from "three";
import type { ComputeNode, Node, TextureNode } from "three/webgpu";
import { Fn, If, float, mix, screenUV, uniform, vec3, vec4 } from "three/tsl";
import type { DebugFolder } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { atmosphere } from "../atmosphere/Atmosphere";
import type { MainScenePass } from "../passes/MainScenePass";
import { renderDevice } from "../RenderDevice";
import { shadowCasters } from "./casters/ShadowCasters";
import { shadowClipmap } from "./pages/ShadowClipmap";
import { ShadowPageCache } from "./pages/ShadowPageCache";
import { ShadowPageRequests } from "./pages/ShadowPageRequests";
import { getReceiverSlope, ShadowSampler } from "./sampling/ShadowSampler";
import { SHADOW_POOL_CAPACITY } from "./shadowConfig";
import {
  addShadowBindings,
  createShadowDebugLegends,
  createShadowDebugOutputs,
  isShadowDebugView,
} from "./shadowDebug";
import { ShadowLayer } from "./ShadowLayer";

const READBACK_INTERVAL_MS = 1000;
const LIGHT_SIZE_DEGREES = 1;

export class ShadowPass {
  readonly sampler;
  readonly stats = {
    needed: 0,
    capacity: SHADOW_POOL_CAPACITY - 1,
    dynamic: 0,
  };
  private readonly uShadowIntensity = uniform(0.8);
  private readonly uLightRadius = uniform(
    Math.tan(MathUtils.degToRad(LIGHT_SIZE_DEGREES) / 2),
  );
  private readonly settings = { lightSize: LIGHT_SIZE_DEGREES };
  private readonly cache;
  private readonly staticLayer;
  private readonly dynamicLayer;
  private readonly computeNodes: ComputeNode[] = [];
  private hasSkippedFrame = true;
  private isShadowDebugActive = false;
  private isReadingStats = false;
  private nextReadbackTime = 0;

  constructor(private readonly mainScenePass: MainScenePass) {
    const requests = new ShadowPageRequests(mainScenePass.depth);
    const cache = new ShadowPageCache(requests);
    this.cache = cache;
    this.staticLayer = new ShadowLayer(cache.staticAllocation, requests);
    this.dynamicLayer = new ShadowLayer(cache.dynamicAllocation, requests);
    this.sampler = new ShadowSampler(mainScenePass, cache, this.uLightRadius);
  }

  warmup() {
    shadowCasters.prepare();
    this.staticLayer.syncGroups();
    this.dynamicLayer.syncGroups();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    const { sampler, mainScenePass } = this;
    const color = sceneColor.sample(screenUV).toVar();
    const directSun = mainScenePass.directSun.sample(screenUV).rgb.toVar();
    const hasDirectSun = directSun.dot(vec3(1)).greaterThan(0);
    const depth = sampler.sampleDepth(screenUV).toVar();
    const receiver = sampler.getReceiver(screenUV, depth).toVar();
    const slope = getReceiverSlope(receiver.xyz).toVar();
    const hasSun = atmosphere.sunIntensity.greaterThan(0).and(hasDirectSun);
    If(hasSun.and(depth.lessThan(1)), () => {
      const visibility = sampler.resolveVisibility(receiver, slope).x;
      const shadow = mix(float(1), visibility, this.uShadowIntensity);
      const clouds = atmosphere.sunlightThroughClouds(receiver.xyz);
      const occlusion = float(1).sub(shadow.mul(clouds));
      const occludedSun = vec4(directSun.mul(occlusion), 0);
      color.assign(color.sub(occludedSun).max(0));
    });
    return color;
  });

  // 1 -> lit
  // 0 -> shadowed
  sample(position: Node<"vec3">, viewDistance: Node<"float">) {
    return this.sampler.sample(position, viewDistance);
  }

  render() {
    if (atmosphere.sunIntensity.value <= 0 && !this.isShadowDebugActive) {
      this.hasSkippedFrame = true;
      return;
    }
    const { staticLayer, dynamicLayer, computeNodes: nodes } = this;
    const casterChanges = shadowCasters.sync();
    const view = shadowClipmap.update(this.hasSkippedFrame);
    this.hasSkippedFrame = false;
    const isStaticLayerStale =
      view.hasViewChanged ||
      view.hasLevelBiasChanged ||
      view.hasLightSpaceChanged ||
      casterChanges.hasTopologyChanged ||
      casterChanges.hasStaticMoved;

    nodes.length = 0;
    if (isStaticLayerStale) staticLayer.collect(nodes, view, casterChanges);
    // dynamic pages start as a copy of their finished static page
    dynamicLayer.collect(nodes, view, casterChanges);
    renderDevice.renderer.compute(nodes);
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
        this.uLightRadius.value = Math.tan(MathUtils.degToRad(value) / 2);
      });
  }

  createDebugLegends() {
    return createShadowDebugLegends();
  }

  createDebugOutputs() {
    return createShadowDebugOutputs(this.sampler, this.cache);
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
}
