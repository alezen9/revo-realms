import type { ComputeNode, Node, TextureNode } from "three/webgpu";
import {
  Fn,
  If,
  float,
  mix,
  screenCoordinate,
  screenUV,
  uniform,
  uvec2,
  vec3,
  vec4,
} from "three/tsl";
import type { DebugFolder } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { atmosphere } from "../atmosphere/Atmosphere";
import { renderDevice } from "../RenderDevice";
import type { MainScenePass } from "../passes/MainScenePass";
import { ShadowCasterGroups } from "./casters/ShadowCasterGroups";
import { shadowCasters } from "./casters/ShadowCasters";
import { shadowMasks } from "./casters/ShadowMasks";
import { shadowClipmap } from "./pages/ShadowClipmap";
import { ShadowPageCache } from "./pages/ShadowPageCache";
import { ShadowPageRequests } from "./pages/ShadowPageRequests";
import { getReceiverSlope, ShadowSampler } from "./sampling/ShadowSampler";
import { SHADOW_POOL_CAPACITY } from "./shadowConfig";
import {
  addShadowBindings,
  createShadowDebugLegends,
  createShadowDebugOutputs,
} from "./shadowDebug";

const READBACK_INTERVAL_MS = 1000;

export class ShadowPass {
  private readonly sampler;
  readonly samplePoint;
  readonly stats = {
    needed: 0,
    capacity: SHADOW_POOL_CAPACITY - 1,
    drawn: 0,
  };
  private readonly uShadowIntensity = uniform(0.8);
  private readonly requests;
  private readonly cache;
  private readonly casterGroups;
  private readonly computeNodes: ComputeNode[] = [];
  private isReadingStats = false;
  private nextReadbackTime = 0;

  constructor(private readonly mainScenePass: MainScenePass) {
    const requests = new ShadowPageRequests(mainScenePass);
    const cache = new ShadowPageCache(requests);
    this.requests = requests;
    this.cache = cache;
    this.casterGroups = new ShadowCasterGroups(cache);
    this.sampler = new ShadowSampler(cache, requests);
    this.samplePoint = this.sampler.samplePoint;
  }

  warmup() {
    shadowCasters.sync();
    this.casterGroups.sync();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    const { sampler, mainScenePass } = this;
    const color = sceneColor.sample(screenUV).toVar();
    const directLight = mainScenePass.directSun.sample(screenUV).rgb.toVar();
    const hasDirectLight = directLight.dot(vec3(1)).greaterThan(0);
    const depth = mainScenePass.loadDepth(uvec2(screenCoordinate)).toVar();
    const receiver = mainScenePass.getSurface(screenUV, depth).toVar();
    const slope = getReceiverSlope(receiver.xyz).toVar();
    If(hasDirectLight.and(depth.lessThan(1)), () => {
      const visibility = sampler.sampleSurface(receiver, slope);
      const shadow = mix(float(1), visibility, this.uShadowIntensity);
      const lightVisibility = atmosphere.sunlightThroughClouds(receiver.xyz);
      const occlusion = float(1).sub(shadow.mul(lightVisibility));
      const occludedLight = vec4(directLight.mul(occlusion), 0);
      color.assign(color.sub(occludedLight).max(0));
    });
    return color;
  });

  render() {
    const { renderer } = renderDevice;
    const { requests, cache, casterGroups, computeNodes: nodes } = this;
    const hasTopologyChanged = shadowCasters.sync();
    renderer.getDrawingBufferSize(shadowClipmap.drawingBufferSize);
    shadowClipmap.uCastersTop.value = shadowCasters.topInMeters;
    shadowClipmap.update();
    if (hasTopologyChanged) {
      casterGroups.sync();
      shadowClipmap.redrawAll();
    }
    shadowMasks.bake(renderer);

    nodes.length = 0;
    requests.updateSize();
    nodes.push(requests.node);
    casterGroups.collectBounds(nodes);
    nodes.push(...cache.preparationNodes);
    casterGroups.collectMarks(nodes);
    nodes.push(...cache.allocationNodes);
    casterGroups.collectRaster(nodes);
    renderer.compute(nodes);
    this.refreshStatsOnInterval();
  }

  addBindings(folder: DebugFolder) {
    addShadowBindings(folder, this.uShadowIntensity);
  }

  createDebugLegends() {
    return createShadowDebugLegends();
  }

  createDebugOutputs() {
    const { mainScenePass, sampler, cache } = this;
    return createShadowDebugOutputs(mainScenePass, sampler, cache);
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
      this.stats.drawn = counts.drawn;
    } finally {
      this.isReadingStats = false;
    }
  }
}
