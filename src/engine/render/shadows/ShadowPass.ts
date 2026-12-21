import type {
  ComputeNode,
  Node,
  TextureNode,
  UniformNode,
  WebGPURenderer,
} from "three/webgpu";
import { Fn, If, float, mix, screenUV, uniform, vec3, vec4 } from "three/tsl";
import type { DebugFolder } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { shadowCasters } from "./casters/ShadowCasters";
import { shadowClipmap, type ShadowFrame } from "./pages/ShadowClipmap";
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

type ShadowPassInputs = {
  renderer: WebGPURenderer;
  depth: TextureNode;
  directLight: TextureNode;
  lightIntensity: UniformNode<"float", number>;
  lightVisibility: (position: Node<"vec3">) => Node<"float">;
};

export class ShadowPass {
  readonly sampler;
  readonly stats = {
    needed: 0,
    capacity: SHADOW_POOL_CAPACITY - 1,
    dynamic: 0,
  };
  private readonly uShadowIntensity = uniform(0.8);
  private readonly requests;
  private readonly cache;
  private readonly staticLayer;
  private readonly dynamicLayer;
  private readonly computeNodes: ComputeNode[] = [];
  private hasSkippedFrame = true;
  private isShadowDebugActive = false;
  private isReadingStats = false;
  private nextReadbackTime = 0;

  constructor(private readonly inputs: ShadowPassInputs) {
    const { depth } = inputs;
    const requests = new ShadowPageRequests(depth);
    const cache = new ShadowPageCache(requests);
    this.requests = requests;
    this.cache = cache;
    this.staticLayer = new ShadowLayer("static", cache, cache.missingPages);
    this.dynamicLayer = new ShadowLayer("dynamic", cache, cache.neededPages);
    this.sampler = new ShadowSampler(depth, cache, requests);
  }

  warmup() {
    shadowCasters.prepare();
    this.staticLayer.syncGroups();
    this.dynamicLayer.syncGroups();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    const { sampler, inputs } = this;
    const color = sceneColor.sample(screenUV).toVar();
    const directLight = inputs.directLight.sample(screenUV).rgb.toVar();
    const hasDirectLight = directLight.dot(vec3(1)).greaterThan(0);
    const depth = sampler.sampleDepth(screenUV).toVar();
    const receiver = sampler.getReceiver(screenUV, depth).toVar();
    const slope = getReceiverSlope(receiver.xyz).toVar();
    const hasLight = inputs.lightIntensity.greaterThan(0).and(hasDirectLight);
    If(hasLight.and(depth.lessThan(1)), () => {
      const visibility = sampler.sampleSurface(receiver, slope);
      const shadow = mix(float(1), visibility, this.uShadowIntensity);
      const lightVisibility = inputs.lightVisibility(receiver.xyz);
      const occlusion = float(1).sub(shadow.mul(lightVisibility));
      const occludedLight = vec4(directLight.mul(occlusion), 0);
      color.assign(color.sub(occludedLight).max(0));
    });
    return color;
  });

  // 1 -> lit
  // 0 -> shadowed
  sample(position: Node<"vec3">, viewDistance: Node<"float">) {
    return this.sampler.samplePoint(position, viewDistance);
  }

  render(frame: ShadowFrame) {
    const { renderer, lightIntensity } = this.inputs;
    if (lightIntensity.value <= 0 && !this.isShadowDebugActive) {
      this.hasSkippedFrame = true;
      return;
    }
    const { requests, cache, computeNodes: nodes } = this;
    const { invalidations, hasTopologyChanged } = shadowCasters.sync();
    renderer.getDrawingBufferSize(shadowClipmap.drawingBufferSize);
    const light = shadowClipmap.update(frame, this.hasSkippedFrame);
    this.hasSkippedFrame = false;
    const { hasSunChanged, hasLightSpaceChanged } = light;

    nodes.length = 0;
    requests.updateSize();
    nodes.push(requests.node);
    cache.collectFrame(nodes, hasLightSpaceChanged, invalidations);
    // moving pages start as a copy of their finished static page
    this.staticLayer.collect(nodes, hasSunChanged, hasTopologyChanged);
    this.dynamicLayer.collect(nodes, hasSunChanged, hasTopologyChanged);
    renderer.compute(nodes);
    this.refreshStatsOnInterval();
  }

  setDebugView(view: string) {
    this.isShadowDebugActive = isShadowDebugView(view);
  }

  addBindings(folder: DebugFolder) {
    addShadowBindings(folder, this.uShadowIntensity);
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
      const counts = await this.cache.readStats(this.inputs.renderer);
      this.stats.needed = counts.needed;
      this.stats.dynamic = counts.dynamic;
    } finally {
      this.isReadingStats = false;
    }
  }
}
