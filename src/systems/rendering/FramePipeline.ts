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
import { VSMPass, type VSMDependencies } from "../vsm/VSMPass";
import { DualKawaseBloomPass } from "./passes/DualKawaseBloomPass";
import { PostChain } from "./PostChain";
import { ScenePass } from "./passes/ScenePass";
import { TexturePass } from "./passes/TexturePass";
import { ACESToneMappingPass } from "./passes/ACESToneMappingPass";
import { WaterPass } from "./passes/WaterPass";
import type { Atmosphere } from "../atmosphere/Atmosphere";
import type { Rain } from "../../entities/rain/Rain";

const BLOOM_OPTIONS = {
  strength: 0.8,
  threshold: 1,
  smoothWidth: 0.04,
  spread: 2,
};

export class FramePipeline extends RenderPipeline {
  private scenePass: ScenePass;
  readonly vsmPass: VSMPass;
  private waterPass: WaterPass;
  private shadowedScene: TextureNode;
  private renderWaterSimulation?: VoidFunction;
  private rain?: Rain;
  private hdrPass: TexturePass;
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
    readonly atmosphere: Atmosphere,
  ) {
    super(renderer);
    renderer.toneMappingExposure = 2;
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
    this.vsmPass = new VSMPass(
      renderer,
      this.scenePass,
      camera,
      vsmDependencies,
      atmosphere,
    );
    this.waterPass = new WaterPass(renderer, stage.waterScene, camera);
    this.hdrPass = new TexturePass(renderer, "Scene HDR");
    this.dualKawaseBloomPass = new DualKawaseBloomPass(renderer, BLOOM_OPTIONS);
    this.acesToneMappingPass = new ACESToneMappingPass();

    const scene = PostChain.from(this.scenePass).pipe(this.vsmPass);
    const shadowedScene = new TexturePass(renderer, "Shadowed scene");
    this.shadowedScene = shadowedScene.apply(scene.output);
    this.shadowedScene.value.format = RGBFormat;
    this.shadowedScene.value.type = UnsignedInt101111Type;
    const { volumetricLight } = this.vsmPass;
    const dryHdr = new NodeMaterial();
    dryHdr.fragmentNode = volumetricLight.apply(scene.output);
    let isLakeVisible = false;

    this.chain = scene
      .pipe({
        apply: () => this.waterPass.apply(this.shadowedScene),
        render: () => {
          isLakeVisible = this.waterPass.hasVisibleSurface();
          if (!isLakeVisible) return;
          shadowedScene.render();
          this.waterPass.render();
        },
      })
      .pipe(volumetricLight)
      .pipe({
        apply: (color) => this.hdrPass.apply(color),
        render: () => {
          const material = isLakeVisible ? undefined : dryHdr;
          if (!this.rain?.isVisible) return this.hdrPass.render(material);
          this.rain.setWaterVisible(isLakeVisible);
          this.hdrPass.render(material, this.renderRain);
        },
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
      ...this.vsmPass.createDebugOutputs(),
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
  };

  private onSlowmoChange = (isEnabled: boolean) => {
    this.saturationTarget = 1;
    if (isEnabled) this.saturationTarget = 0;
  };

  private onEngineUpdate = ({ delta }: { delta: number }) => {
    this.atmosphere.update(delta);
    this.rain?.update(delta);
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
      label: "Exposure",
      min: 0,
      max: 10,
      step: 0.01,
    });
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
    this.needsUpdate = true;
    const legend = this.debugLegends[target];
    this.debugLegend.text = legend ?? "";
    this.debugLegendBinding.hidden = !legend;
  };

  setWaterSimulation(render: VoidFunction) {
    this.renderWaterSimulation = render;
  }

  setRain(rain: Rain) {
    this.rain = rain;
  }

  private renderRain = () => {
    if (!this.rain) return;
    this.renderer.render(this.rain.scene, this.stage.renderCamera);
  };

  async compileAsync() {
    this.vsmPass.prepare();
    this.atmosphere.renderLuts();
    await this.scenePass.compileAsync(this.renderer);
    await this.waterPass.compileAsync(this.renderer);
  }

  get mainSceneColorNode() {
    return this.shadowedScene;
  }

  get mainSceneDepthNode() {
    return this.scenePass.depth;
  }

  get mainSceneWaterNode() {
    return this.waterPass.output;
  }

  render() {
    const toneMapping = this.renderer.toneMapping;
    const outputColorSpace = this.renderer.outputColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.outputColorSpace = ColorManagement.workingColorSpace;
    try {
      this.atmosphere.renderLuts();
      this.renderWaterSimulation?.();
      this.chain.render();
    } finally {
      this.renderer.toneMapping = toneMapping;
      this.renderer.outputColorSpace = outputColorSpace;
    }
    super.render();
  }
}
