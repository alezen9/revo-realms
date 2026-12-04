import { Vector3, type Camera, type Mesh } from "three";
import type {
  ComputeNode,
  Node,
  TextureNode,
  WebGPURenderer,
} from "three/webgpu";
import { Fn, If, float, mix, screenUV, uniform, vec4 } from "three/tsl";
import type { Assets } from "../assets/Assets";
import type { Atmosphere } from "../atmosphere/Atmosphere";
import type { DebugFolder } from "../debug/DebugPanel";
import type { PerformanceMonitor } from "../monitoring/PerformanceMonitor";
import type { ScenePass } from "../rendering/passes/ScenePass";
import { VSMCasters, type VSMCasterOptions } from "./casters/VSMCasters";
import { VSMClipmap } from "./pages/VSMClipmap";
import { VSMPages } from "./pages/VSMPages";
import { VSMRasterizer } from "./raster/VSMRasterizer";
import { VSMSampler } from "./sampling/VSMSampler";
import { VSMVolumetricLight } from "./VSMVolumetricLight";
import { VSM_MIN_TEXEL_METERS } from "./vsmConfig";
import {
  addShadowBindings,
  createShadowDebugLegends,
  createShadowDebugOutputs,
  isShadowDebugView,
} from "./vsmDebug";

const SUN_REPROJECTION_DISTANCE_METERS = 8;
const SUN_DIRECTION_THRESHOLD_SQUARED =
  (VSM_MIN_TEXEL_METERS / SUN_REPROJECTION_DISTANCE_METERS) ** 2;

export type VSMDependencies = {
  assets: Assets;
  performanceMonitor: PerformanceMonitor;
};

export class VSMPass {
  readonly volumetricLight: VSMVolumetricLight;
  private readonly assets: Assets;
  private readonly clipmap: VSMClipmap;
  private readonly pages: VSMPages;
  private readonly sampler: VSMSampler;
  private readonly casters = new VSMCasters();
  private readonly rasterizer: VSMRasterizer;
  private readonly sunRayDirection = new Vector3();
  private readonly shadowDirection = uniform(new Vector3());
  private readonly shadowIntensity = uniform(0.8);
  private readonly maxSoftness = uniform(4.5);
  private readonly computeNodes: ComputeNode[] = [];
  private hasSkippedFrame = false;
  private isShadowDebugActive = false;
  private lastClockRevision = -1;
  private lastMaxSoftness = -1;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: ScenePass,
    private camera: Camera,
    dependencies: VSMDependencies,
    private readonly atmosphere: Atmosphere,
  ) {
    const { assets, performanceMonitor } = dependencies;
    this.assets = assets;
    this.shadowDirection.value.copy(atmosphere.sunDirection.value).negate();
    this.clipmap = new VSMClipmap(renderer, this.shadowDirection);
    this.clipmap.setCamera(camera);
    this.pages = new VSMPages(renderer, this.clipmap, {
      depth: scene.depthTexture,
      softReceiver: scene.softShadow.value,
      filterRadiusTexels: this.maxSoftness,
    });
    this.rasterizer = new VSMRasterizer(this.casters, this.pages, this.clipmap);
    this.sampler = new VSMSampler(
      this.clipmap,
      this.pages,
      scene,
      this.rasterizer.staticPool,
      this.rasterizer.dynamicPool,
      this.maxSoftness,
    );
    this.volumetricLight = new VSMVolumetricLight(
      renderer,
      camera,
      this.clipmap,
      this.sampler,
      atmosphere,
    );
    performanceMonitor.setShadowPageStats(this.pages.stats);
  }

  setCamera(camera: Camera) {
    this.camera = camera;
    this.clipmap.setCamera(camera);
    this.volumetricLight.setCamera(camera);
  }

  registerCaster(mesh: Mesh, options?: VSMCasterOptions) {
    this.casters.registerCaster(mesh, options);
  }

  unregisterCaster(mesh: Mesh) {
    this.casters.unregisterCaster(mesh);
  }

  setCasterDepthBiasById(id: string, depthBias: number) {
    this.casters.setCasterDepthBiasById(id, depthBias);
  }

  prepare() {
    this.rasterizer.prepare();
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    return this.resolveShadows(sceneColor.sample(screenUV), screenUV);
  });

  render() {
    const { sunDirection, sunIntensity } = this.atmosphere;
    if (sunIntensity.value <= 0 && !this.isShadowDebugActive) {
      this.hasSkippedFrame = true;
      return;
    }

    const { clockRevision } = this.atmosphere;
    const hasClockChanged = clockRevision !== this.lastClockRevision;
    this.lastClockRevision = clockRevision;
    const shadowDirection = this.shadowDirection.value;
    const sunRayDirection = this.sunRayDirection
      .copy(sunDirection.value)
      .negate();
    const directionChange = shadowDirection.distanceToSquared(sunRayDirection);
    if (
      hasClockChanged ||
      this.hasSkippedFrame ||
      directionChange >= SUN_DIRECTION_THRESHOLD_SQUARED
    )
      shadowDirection.copy(sunRayDirection);

    const { clipmap, pages, rasterizer, computeNodes } = this;
    const { hasSunChanged, hasViewChanged, hasLevelBiasChanged } =
      clipmap.beginFrame(this.camera, shadowDirection);
    const { min, max } = this.assets.resources.heightmap.userData;
    if (typeof min !== "number" || typeof max !== "number")
      throw new Error("Shadows require terrain height bounds");
    const {
      hasStaticDepthRangeChanged,
      hasStaticGeometryChanged,
      hasStaticPlacementChanged,
      hasDynamicRosterChanged,
      staticInvalidations,
    } = rasterizer.sync({ min, max }, hasSunChanged);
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
    this.renderer.compute(computeNodes);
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
    return createShadowDebugOutputs(
      this.clipmap,
      this.pages,
      this.sampler,
      this.volumetricLight,
    );
  }

  private resolveShadows = Fn<
    [sceneColor: Node<"vec4">, uv: Node<"vec2">],
    Node<"vec4">
  >(([sceneColor, uv]) => {
    const result = sceneColor.toVar();
    If(this.atmosphere.sunIntensity.greaterThan(0), () => {
      const { depth, worldPosition, viewDistance } =
        this.sampler.getReceiver(uv);
      const visibility = this.sampler.resolveVisibility(
        uv,
        depth,
        worldPosition,
        viewDistance,
      );
      If(depth.lessThan(1), () => {
        const directSun = this.scene.directSun.sample(uv).rgb;
        const cloudVisibility = this.atmosphere.cloudVisibility(worldPosition);
        const shadowVisibility = mix(
          float(1),
          visibility,
          this.shadowIntensity,
        );
        const sunOcclusion = float(1).sub(
          shadowVisibility.mul(cloudVisibility),
        );
        result.assign(
          sceneColor.sub(vec4(directSun.mul(sunOcclusion), 0)).max(0),
        );
      });
    });
    return result;
  });
}
