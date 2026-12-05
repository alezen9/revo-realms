import {
  ColorManagement,
  NoToneMapping,
  RGBFormat,
  UnsignedInt101111Type,
  type Box3,
  type Texture,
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
} from "../tooling/debug/DebugPanel";
import type { EventBus } from "../app/EventBus";
import type { ComputeScheduler } from "./gpu/ComputeScheduler";
import type { Stage } from "./scene/Stage";
import { VSMPass } from "./vsm/VSMPass";
import { DualKawaseBloomPass } from "./passes/DualKawaseBloomPass";
import { ScenePass } from "./passes/ScenePass";
import { TexturePass } from "./passes/TexturePass";
import { ACESToneMappingPass } from "./passes/ACESToneMappingPass";
import { WaterPass } from "./passes/WaterPass";
import type { Atmosphere } from "./atmosphere/Atmosphere";
import type { Rain } from "../world/rain/Rain";

const BLOOM_OPTIONS = {
  strength: 0.8,
  threshold: 1,
  smoothWidth: 1,
  spread: 2,
};

export class FramePipeline extends RenderPipeline {
  private scenePass: ScenePass;
  readonly vsmPass: VSMPass;
  private waterPass: WaterPass;
  private shadowedScenePass: TexturePass;
  private shadowedScene: TextureNode;
  private renderWaterSimulation?: VoidFunction;
  private rain?: Rain;
  private hdrPass: TexturePass;
  private dryHdr = new NodeMaterial();
  private dualKawaseBloomPass: DualKawaseBloomPass;
  private acesToneMappingPass: ACESToneMappingPass;
  private saturationTarget = 1;
  private saturationLerpSpeed = 14;
  private stage: Stage;
  private readonly offCameraChange: VoidFunction;
  private readonly offSlowmoChange: VoidFunction;
  private debugView = {
    target: "Scene",
  };
  private debugOutputs: Record<string, ReturnType<typeof renderOutput>>;
  private debugLegends: Record<string, string>;
  private debugLegend = { text: "" };
  private debugLegendBinding?: DebugBinding<string>;

  constructor(
    renderer: WebGPURenderer,
    stage: Stage,
    eventBus: EventBus,
    debugPanel: DebugPanel | undefined,
    terrainBounds: Box3,
    readonly atmosphere: Atmosphere,
    noiseAtlas: Texture,
    private readonly computeScheduler: ComputeScheduler,
  ) {
    super(renderer);
    renderer.toneMappingExposure = atmosphere.exposure;
    this.outputColorTransform = false;
    this.stage = stage;

    const camera = this.stage.renderCamera;
    this.scenePass = new ScenePass(renderer, stage.mainScene, camera);
    this.vsmPass = new VSMPass(
      renderer,
      this.scenePass,
      camera,
      terrainBounds,
      atmosphere,
      noiseAtlas,
    );
    this.waterPass = new WaterPass(renderer, stage.waterScene, camera);
    this.shadowedScenePass = new TexturePass(renderer, "Shadowed scene");
    this.hdrPass = new TexturePass(renderer, "Scene HDR");
    this.dualKawaseBloomPass = new DualKawaseBloomPass(renderer, BLOOM_OPTIONS);
    this.acesToneMappingPass = new ACESToneMappingPass();

    const shadowedColor = this.vsmPass.apply(this.scenePass.output);
    this.shadowedScene = this.shadowedScenePass.apply(shadowedColor);
    this.shadowedScene.value.format = RGBFormat;
    this.shadowedScene.value.type = UnsignedInt101111Type;
    const { volumetricLight } = this.vsmPass;
    this.dryHdr.fragmentNode = volumetricLight.apply(shadowedColor);
    const waterColor = this.waterPass.apply(this.shadowedScene);
    const hdrColor = this.hdrPass.apply(volumetricLight.apply(waterColor));
    const bloomColor = this.dualKawaseBloomPass.apply(hdrColor);
    const sceneOutput = this.acesToneMappingPass.apply(bloomColor);

    this.debugOutputs = {
      Scene: sceneOutput,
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
    if (debugPanel)
      this.debugLegendBinding = this.addBindings(debugPanel.rendering);
    this.selectDebugView();

    this.offCameraChange = eventBus.on(
      "engine-camera-change",
      this.onCameraChange,
    );
    this.offSlowmoChange = eventBus.on(
      "engine-slowmo-change",
      this.onSlowmoChange,
    );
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

  update(delta: number) {
    this.atmosphere.update(delta);
    this.rain?.update(delta);
    const { saturation } = this.acesToneMappingPass;
    if (saturation.value === this.saturationTarget) return;
    const t = 1 - Math.exp(-this.saturationLerpSpeed * delta);
    saturation.value += (this.saturationTarget - saturation.value) * t;
  }

  private addBindings(rendering: DebugFolder) {
    const output = rendering.addFolder({ title: "Output", expanded: false });
    const viewOptions: Record<string, string> = {};
    for (const view of Object.keys(this.debugOutputs)) viewOptions[view] = view;
    output
      .addBinding(this.debugView, "target", {
        label: "View",
        options: viewOptions,
      })
      .on("change", this.selectDebugView);
    let rows = 1;
    for (const legend of Object.values(this.debugLegends))
      rows = Math.max(rows, legend.split("\n").length);
    const legendBinding = output.addBinding(this.debugLegend, "text", {
      label: undefined,
      readonly: true,
      multiline: true,
      rows,
    });
    const bloomFolder = rendering.addFolder({
      title: "Bloom",
      expanded: false,
    });
    this.dualKawaseBloomPass.addBindings(bloomFolder);
    const shadowsFolder = rendering.addFolder({
      title: "Shadows",
      expanded: false,
    });
    this.vsmPass.addBindings(shadowsFolder);
    return legendBinding;
  }

  private selectDebugView = () => {
    const { target } = this.debugView;
    this.outputNode = this.debugOutputs[target] ?? this.debugOutputs.Scene;
    this.vsmPass.setDebugView(target);
    this.needsUpdate = true;
    const legend = this.debugLegends[target];
    this.debugLegend.text = legend ?? "";
    if (this.debugLegendBinding) this.debugLegendBinding.hidden = !legend;
  };

  setWaterSimulation(render: VoidFunction) {
    this.renderWaterSimulation = render;
    return () => {
      if (this.renderWaterSimulation === render)
        this.renderWaterSimulation = undefined;
    };
  }

  setRain(rain: Rain) {
    this.rain = rain;
    return () => {
      if (this.rain === rain) this.rain = undefined;
    };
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
    this.renderer.toneMappingExposure = this.atmosphere.exposure;
    const toneMapping = this.renderer.toneMapping;
    const outputColorSpace = this.renderer.outputColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.outputColorSpace = ColorManagement.workingColorSpace;
    try {
      this.atmosphere.renderLuts();
      this.computeScheduler.render();
      this.renderWaterSimulation?.();
      this.scenePass.render();
      this.vsmPass.render();
      const isLakeVisible = this.waterPass.hasVisibleSurface();
      if (isLakeVisible) {
        this.shadowedScenePass.render();
        this.waterPass.render();
      }
      this.vsmPass.volumetricLight.render();
      const material = isLakeVisible ? undefined : this.dryHdr;
      if (this.rain?.isVisible) {
        this.rain.setWaterVisible(isLakeVisible);
        this.hdrPass.render(material, this.renderRain);
      } else {
        this.hdrPass.render(material);
      }
      this.dualKawaseBloomPass.render();
    } finally {
      this.renderer.toneMapping = toneMapping;
      this.renderer.outputColorSpace = outputColorSpace;
    }
    super.render();
  }

  dispose() {
    this.offCameraChange();
    this.offSlowmoChange();
    this.dualKawaseBloomPass.dispose();
    this.hdrPass.dispose();
    this.dryHdr.dispose();
    this.shadowedScenePass.dispose();
    this.waterPass.dispose();
    this.vsmPass.dispose();
    this.scenePass.dispose();
    this.atmosphere.dispose();
    super.dispose();
  }
}
