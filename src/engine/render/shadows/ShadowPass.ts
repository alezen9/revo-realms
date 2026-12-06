import { Vector3 } from "three";
import type { ComputeNode, Node, TextureNode } from "three/webgpu";
import { Fn, If, float, mix, screenUV, uniform, vec4 } from "three/tsl";
import { atmosphere } from "../atmosphere/Atmosphere";
import { timeOfDay } from "../../environment/TimeOfDay";
import { assets } from "../../assets/Assets";
import { stage } from "../Stage";
import type { DebugFolder } from "../../debug/DebugPanel";
import type { MainScenePass } from "../passes/MainScenePass";
import { shadowCasters } from "./casters/ShadowCasters";
import { ShadowClipmap } from "./pages/ShadowClipmap";
import { ShadowPages } from "./pages/ShadowPages";
import { ShadowRasterizer } from "./raster/ShadowRasterizer";
import { ShadowSampler } from "./sampling/ShadowSampler";
import { SHADOW_MIN_TEXEL_METERS } from "./shadowConfig";
import {
  addShadowBindings,
  createShadowDebugLegends,
  createShadowDebugOutputs,
  isShadowDebugView,
} from "./shadowDebug";
import { renderDevice } from "../RenderDevice";

const SUN_REPROJECTION_DISTANCE_METERS = 8;
const SUN_DIRECTION_THRESHOLD_SQUARED =
  (SHADOW_MIN_TEXEL_METERS / SUN_REPROJECTION_DISTANCE_METERS) ** 2;

export class ShadowPass {
  readonly clipmap: ShadowClipmap;
  private readonly pages: ShadowPages;
  readonly sampler: ShadowSampler;
  private readonly rasterizer: ShadowRasterizer;
  private readonly sunRayDirection = new Vector3();
  private readonly shadowDirection = uniform(new Vector3());
  private readonly shadowIntensity = uniform(0.8);
  private readonly maxSoftness = uniform(4.5);
  private readonly computeNodes: ComputeNode[] = [];
  private hasSkippedFrame = false;
  private isShadowDebugActive = false;
  private lastJumpRevision = -1;
  private lastMaxSoftness = -1;
  private camera = stage.renderCamera;
  private readonly terrainBounds = assets.resources.heightfield.shadowBounds;

  constructor(private readonly mainScenePass: MainScenePass) {
    const { renderer } = renderDevice;
    this.shadowDirection.value.copy(atmosphere.sunDirection.value).negate();
    this.clipmap = new ShadowClipmap(renderer, this.shadowDirection);
    this.clipmap.setCamera(this.camera);
    this.pages = new ShadowPages(renderer, this.clipmap, {
      depth: mainScenePass.depthTexture,
      softReceiver: mainScenePass.softShadow.value,
      filterRadiusTexels: this.maxSoftness,
    });
    this.rasterizer = new ShadowRasterizer(
      shadowCasters,
      this.pages,
      this.clipmap,
    );
    this.sampler = new ShadowSampler(
      this.clipmap,
      this.pages,
      mainScenePass,
      this.rasterizer.staticPool,
      this.rasterizer.dynamicPool,
      this.maxSoftness,
    );
  }

  get stats() {
    return this.pages.stats;
  }

  warmup() {
    this.rasterizer.prepare();
  }

  dispose() {
    this.rasterizer.dispose();
    this.pages.dispose();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    return this.resolveShadows(sceneColor.sample(screenUV), screenUV);
  });

  render() {
    const camera = stage.renderCamera;
    if (camera !== this.camera) {
      this.camera = camera;
      this.clipmap.setCamera(camera);
    }
    const { sunDirection, sunIntensity } = atmosphere;
    if (sunIntensity.value <= 0 && !this.isShadowDebugActive) {
      this.hasSkippedFrame = true;
      return;
    }

    const { jumpRevision } = timeOfDay;
    const hasTimeJumped = jumpRevision !== this.lastJumpRevision;
    this.lastJumpRevision = jumpRevision;
    const shadowDirection = this.shadowDirection.value;
    const sunRayDirection = this.sunRayDirection
      .copy(sunDirection.value)
      .negate();
    const directionChange = shadowDirection.distanceToSquared(sunRayDirection);
    if (
      hasTimeJumped ||
      this.hasSkippedFrame ||
      directionChange >= SUN_DIRECTION_THRESHOLD_SQUARED
    )
      shadowDirection.copy(sunRayDirection);

    const { clipmap, pages, rasterizer, computeNodes } = this;
    const { hasSunChanged, hasViewChanged, hasLevelBiasChanged } =
      clipmap.beginFrame(this.camera, shadowDirection);
    const {
      hasStaticDepthRangeChanged,
      hasStaticGeometryChanged,
      hasStaticPlacementChanged,
      hasDynamicRosterChanged,
      staticInvalidations,
    } = rasterizer.sync(this.terrainBounds, hasSunChanged);
    if (!hasSunChanged && (hasStaticDepthRangeChanged || this.hasSkippedFrame))
      clipmap.invalidateAllPages();

    const hasFilterChanged = this.lastMaxSoftness !== this.maxSoftness.value;
    this.lastMaxSoftness = this.maxSoftness.value;
    const shouldRequestPages =
      hasViewChanged ||
      hasSunChanged ||
      hasLevelBiasChanged ||
      hasFilterChanged ||
      hasStaticGeometryChanged ||
      hasStaticPlacementChanged ||
      hasDynamicRosterChanged ||
      this.hasSkippedFrame;
    this.hasSkippedFrame = false;
    computeNodes.length = 0;
    pages.collectRequestNodes(computeNodes, shouldRequestPages);
    if (
      pages.collectResidencyNodes(
        computeNodes,
        shouldRequestPages,
        staticInvalidations,
      )
    )
      rasterizer.collectStaticNodes(computeNodes);
    pages.collectDynamicPrepareNodes(computeNodes);
    rasterizer.collectDynamicBoundsNodes(computeNodes);
    pages.collectDynamicJobsNodes(computeNodes);
    rasterizer.collectDynamicRasterNodes(computeNodes);
    renderDevice.renderer.compute(computeNodes);
  }

  setDebugView(view: string) {
    this.isShadowDebugActive = isShadowDebugView(view);
  }

  addBindings(folder: DebugFolder) {
    addShadowBindings(folder, this.shadowIntensity, this.sampler.filter);
    const { stats } = this.pages;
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
    return createShadowDebugOutputs(this.clipmap, this.pages, this.sampler);
  }

  private resolveShadows = Fn<
    [sceneColor: Node<"vec4">, uv: Node<"vec2">],
    Node<"vec4">
  >(([sceneColor, uv]) => {
    const result = sceneColor.toVar();
    If(atmosphere.sunIntensity.greaterThan(0), () => {
      const { depth, worldPosition, viewDistance } =
        this.sampler.getReceiver(uv);
      const visibility = this.sampler.resolveVisibility(
        uv,
        depth,
        worldPosition,
        viewDistance,
      );
      If(depth.lessThan(1), () => {
        const directSun = this.mainScenePass.directSun.sample(uv).rgb;
        const sunlightThroughClouds =
          atmosphere.sunlightThroughClouds(worldPosition);
        const shadowVisibility = mix(
          float(1),
          visibility,
          this.shadowIntensity,
        );
        const sunOcclusion = float(1).sub(
          shadowVisibility.mul(sunlightThroughClouds),
        );
        result.assign(
          sceneColor.sub(vec4(directSun.mul(sunOcclusion), 0)).max(0),
        );
      });
    });
    return result;
  });
}
