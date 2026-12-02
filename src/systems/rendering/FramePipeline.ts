import {
  ColorManagement,
  NoToneMapping,
  RGBFormat,
  UnsignedInt101111Type,
} from "three";
import {
  NodeMaterial,
  RenderPipeline,
  WebGPURenderer,
  type Node,
  type TextureNode,
} from "three/webgpu";
import { renderOutput, screenUV, vec3, vec4 } from "three/tsl";
import type {
  DebugBinding,
  DebugFolder,
  DebugPanel,
} from "../debug/DebugPanel";
import type { EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";
import type { AtmospherePass } from "../atmosphere/AtmospherePass";
import { VSMPass, type VSMDependencies } from "../vsm/VSMPass";
import { DualKawaseBloomPass } from "./passes/DualKawaseBloomPass";
import { PostChain } from "./PostChain";
import { PrecipitationPass } from "./passes/PrecipitationPass";
import { ScenePass } from "./passes/ScenePass";
import { SurfaceHeightPass } from "./passes/SurfaceHeightPass";
import { CloudShadowPass } from "./passes/CloudShadowPass";
import { SkyPass } from "./passes/SkyPass";
import { TexturePass } from "./passes/TexturePass";
import { AutoExposure } from "./AutoExposure";
import { ACESToneMappingPass } from "./passes/ACESToneMappingPass";
import { WaterPass } from "./passes/WaterPass";

const BLOOM_OPTIONS = {
  strength: 0.8,
  threshold: 1,
  smoothWidth: 1,
  spread: 2,
};
const SURFACE_HEIGHT_VIEW = "Surface height";

export class FramePipeline extends RenderPipeline {
  private scenePass: ScenePass;
  readonly vsmPass: VSMPass;
  private waterPass: WaterPass;
  private precipitationPass: PrecipitationPass;
  readonly surfaceHeightPass: SurfaceHeightPass;
  readonly cloudShadowPass: CloudShadowPass;
  readonly skyPass: SkyPass;
  private atmosphere: AtmospherePass;
  private isSurfaceHeightViewed = false;
  private shadowedScene: TextureNode;
  private hdrPass: TexturePass;
  private autoExposure: AutoExposure;
  private dualKawaseBloomPass: DualKawaseBloomPass;
  private acesToneMappingPass: ACESToneMappingPass;
  private chain: PostChain<ReturnType<typeof renderOutput>>;
  private saturationTarget = 1;
  private saturationLerpSpeed = 14;
  private stage: Stage;
  private eventBus: EventBus;
  private debugPanel: DebugPanel;
  private debugFolder: DebugFolder;
  private debugView = {
    target: "Scene",
  };
  private debugOutputs: Record<string, ReturnType<typeof renderOutput>>;
  private debugLegends: Record<string, string>;
  private debugLegend = { text: "" };
  private debugLegendBinding: DebugBinding<string>;

  constructor(
    renderer: WebGPURenderer,
    stage: Stage,
    eventBus: EventBus,
    debugPanel: DebugPanel,
    vsmDependencies: VSMDependencies,
  ) {
    super(renderer);
    renderer.toneMappingExposure = 1;
    this.outputColorTransform = false;
    this.stage = stage;
    this.eventBus = eventBus;
    this.debugPanel = debugPanel;

    this.debugFolder = this.debugPanel.rendering.addFolder({
      title: "Output",
      expanded: false,
    });

    const camera = this.stage.renderCamera;
    this.scenePass = new ScenePass(renderer, stage.mainScene, camera);
    this.cloudShadowPass = new CloudShadowPass(
      renderer,
      vsmDependencies.environment,
      vsmDependencies.assets,
    );
    this.cloudShadowPass.debugClouds(this.debugPanel.environment);
    const { atmosphere } = vsmDependencies;
    this.atmosphere = atmosphere;
    atmosphere.debugAtmosphere(this.debugPanel.environment);
    atmosphere.debugAerialPerspective(this.debugPanel.lighting);
    this.skyPass = new SkyPass(
      renderer,
      vsmDependencies.environment,
      atmosphere,
      this.cloudShadowPass,
      vsmDependencies.assets,
      stage.mainScene,
    );
    this.skyPass.debugSky(this.debugPanel.lighting);
    this.vsmPass = new VSMPass(
      renderer,
      this.scenePass,
      camera,
      vsmDependencies,
      this.cloudShadowPass,
    );
    this.waterPass = new WaterPass(renderer, stage.waterScene, camera);
    this.precipitationPass = new PrecipitationPass(
      renderer,
      stage.precipitationScene,
      camera,
    );
    this.surfaceHeightPass = new SurfaceHeightPass(
      renderer,
      stage.mainScene,
      stage.waterScene,
      vsmDependencies.assets.resources.heightmap,
    );
    this.hdrPass = new TexturePass(renderer, "Scene HDR");
    this.autoExposure = new AutoExposure(this.hdrPass.texture);
    const { exposure } = this.autoExposure;
    this.dualKawaseBloomPass = new DualKawaseBloomPass(renderer, BLOOM_OPTIONS);
    this.acesToneMappingPass = new ACESToneMappingPass();

    const scene = PostChain.from(this.scenePass).pipe(this.vsmPass);
    const shadowedScene = new TexturePass(renderer, "Shadowed scene");
    this.shadowedScene = shadowedScene.apply(scene.output);
    this.shadowedScene.value.format = RGBFormat;
    this.shadowedScene.value.type = UnsignedInt101111Type;
    const { volumetricLight } = this.vsmPass;
    const sceneDepth = this.scenePass.depth.sample(screenUV).r;
    const dryHdr = new NodeMaterial();
    const dryOpaque = atmosphere.applySceneAerialPerspective(
      scene.output,
      sceneDepth,
    );
    const dryScene = volumetricLight.apply(dryOpaque);
    const dryComposite = this.precipitationPass.apply(dryScene);
    dryHdr.fragmentNode = exposeScene(dryComposite, exposure);
    let isLakeVisible = false;

    this.chain = scene
      .pipe({
        apply: () =>
          this.waterPass.apply(
            atmosphere.applySceneAerialPerspective(
              this.shadowedScene.sample(screenUV),
              sceneDepth,
            ),
          ),
        render: () => {
          isLakeVisible = this.waterPass.hasVisibleSurface();
          if (!isLakeVisible) return;
          shadowedScene.render();
          this.waterPass.render();
        },
      })
      .pipe(volumetricLight)
      .pipe(this.precipitationPass)
      .pipe({
        apply: (color) => this.hdrPass.apply(exposeScene(color, exposure)),
        render: () => this.hdrPass.render(isLakeVisible ? undefined : dryHdr),
      })
      .pipe(this.dualKawaseBloomPass)
      .pipe(this.acesToneMappingPass);

    this.debugOutputs = {
      Scene: this.chain.output,
      "Direct sun": renderOutput(
        vec4(this.scenePass.directSun.sample(screenUV).rgb, 1),
        NoToneMapping,
      ),
      "Shadow softness": renderOutput(
        vec4(vec3(this.scenePass.softShadow.sample(screenUV).r), 1),
        NoToneMapping,
      ),
      ...this.vsmPass.createDebugOutputs(stage.mainScene),
      [SURFACE_HEIGHT_VIEW]: renderOutput(
        vec4(this.surfaceHeightPass.sampleDebugView(), 1),
        NoToneMapping,
      ),
    };
    this.debugLegends = this.vsmPass.createDebugLegends();
    this.debugLegendBinding = this.addBindings();
    this.selectDebugView();

    this.eventBus.on("engine-camera-change", this.onCameraChange);
    this.eventBus.on("engine-slowmo-change", this.onSlowmoChange);
    this.eventBus.on("engine-render-update", this.onEngineUpdate);
  }

  private onCameraChange = () => {
    const camera = this.stage.renderCamera;
    this.scenePass.setCamera(camera);
    this.vsmPass.setCamera(camera);
    this.waterPass.setCamera(camera);
    this.precipitationPass.setCamera(camera);
  };

  private onSlowmoChange = (isEnabled: boolean) => {
    this.saturationTarget = 1;
    if (isEnabled) this.saturationTarget = 0;
  };

  private onEngineUpdate = ({ delta }: { delta: number }) => {
    this.autoExposure.uDelta.value = delta;
    const { saturation } = this.acesToneMappingPass;
    if (saturation.value === this.saturationTarget) return;
    const t = 1 - Math.exp(-this.saturationLerpSpeed * delta);
    saturation.value += (this.saturationTarget - saturation.value) * t;
  };

  private addBindings() {
    const viewOptions: Record<string, string> = {};
    for (const view of Object.keys(this.debugOutputs)) viewOptions[view] = view;
    this.debugFolder
      .addBinding(this.debugView, "target", {
        label: "View",
        options: viewOptions,
      })
      .on("change", this.selectDebugView);
    let rows = 1;
    for (const legend of Object.values(this.debugLegends))
      rows = Math.max(rows, legend.split("\n").length);
    const legendBinding = this.debugFolder.addBinding(
      this.debugLegend,
      "text",
      {
        label: undefined,
        readonly: true,
        multiline: true,
        rows,
      },
    );
    this.debugFolder.addBinding(this.renderer, "toneMappingExposure", {
      label: "Exposure bias",
      min: 0,
      max: 10,
      step: 0.01,
    });
    this.autoExposure.debugExposure(this.debugFolder);
    const bloomFolder = this.debugPanel.rendering.addFolder({
      title: "Bloom",
      expanded: false,
    });
    this.dualKawaseBloomPass.addBindings(bloomFolder);
    const shadowsFolder = this.debugPanel.rendering.addFolder({
      title: "Shadows",
      expanded: false,
    });
    this.vsmPass.addBindings(shadowsFolder);
    const volumetricLightFolder = this.debugPanel.rendering.addFolder({
      title: "Volumetric light",
      expanded: false,
    });
    this.vsmPass.volumetricLight.addBindings(volumetricLightFolder);
    return legendBinding;
  }

  private selectDebugView = () => {
    const { target } = this.debugView;
    this.outputNode = this.debugOutputs[target] ?? this.debugOutputs.Scene;
    this.vsmPass.setDebugView(target);
    this.isSurfaceHeightViewed = target === SURFACE_HEIGHT_VIEW;
    this.needsUpdate = true;
    const legend = this.debugLegends[target];
    this.debugLegend.text = legend ?? "";
    this.debugLegendBinding.hidden = !legend;
  };

  async compileAsync() {
    await this.scenePass.compileAsync(this.renderer);
    await this.waterPass.compileAsync(this.renderer);
    await this.precipitationPass.compileAsync(this.renderer);
  }

  sampleMainSceneColor(uv: Node<"vec2">) {
    return this.shadowedScene.sample(uv);
  }

  get mainSceneDepthNode() {
    return this.scenePass.depth;
  }

  render() {
    const toneMapping = this.renderer.toneMapping;
    const outputColorSpace = this.renderer.outputColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.outputColorSpace = ColorManagement.workingColorSpace;
    try {
      if (this.isSurfaceHeightViewed) this.surfaceHeightPass.request();
      this.surfaceHeightPass.render(this.stage.renderCamera);
      this.cloudShadowPass.render();
      this.renderer.compute(this.autoExposure.computeUpdate);
      const { playerCamera, renderCamera } = this.stage;
      this.atmosphere.render(renderCamera, renderCamera === playerCamera);
      this.skyPass.render(renderCamera);
      this.chain.render();
    } finally {
      this.renderer.toneMapping = toneMapping;
      this.renderer.outputColorSpace = outputColorSpace;
    }
    super.render();
  }
}

const exposeScene = (color: Node<"vec4">, exposure: Node<"float">) =>
  vec4(color.rgb.mul(exposure), color.a);
