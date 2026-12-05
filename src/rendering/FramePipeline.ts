import {
  ColorManagement,
  NoToneMapping,
  RGBFormat,
  UnsignedInt101111Type,
} from "three";
import type { Node } from "three/webgpu";
import { mix, screenUV, vec3, vec4 } from "three/tsl";
import {
  debugPanel,
  type DebugBinding,
  type DebugFolder,
} from "../tooling/debug/DebugPanel";
import { eventBus } from "../app/EventBus";
import { graphics } from "./Graphics";
import { stage } from "./scene/Stage";
import { assets } from "../assets/Assets";
import { TOOLING_FLAGS } from "../tooling/debug/toolingFlags";
import { VSMPass } from "./vsm/VSMPass";
import { BloomPass } from "./passes/BloomPass";
import type { ComputePass } from "./passes/ComputePass";
import { MainScenePass } from "./passes/MainScenePass";
import { TexturePass } from "./passes/TexturePass";
import { OutputPass } from "./passes/OutputPass";
import { WaterPass } from "./passes/WaterPass";
import { VolumetricLightPass } from "./passes/VolumetricLightPass";
import { RainPass } from "./passes/RainPass";
import { atmosphere } from "./atmosphere/Atmosphere";
import type { Rain } from "../world/rain/Rain";

export type Pass = { render(): void };

export type PassSlot = "waterRipples";

type PipelinePass = {
  pass?: Pass;
  slot?: PassSlot;
  when?: () => boolean;
};

export class FramePipeline {
  readonly vsmPass: VSMPass;
  private readonly mainScenePass: MainScenePass;
  private readonly sceneColorPass: TexturePass;
  private readonly waterPass: WaterPass;
  private readonly volumetricLightPass: VolumetricLightPass;
  private readonly compositePass: TexturePass;
  private readonly compositeWithoutWaterPass: TexturePass;
  private readonly rainPass: RainPass;
  private readonly bloomPass: BloomPass;
  private readonly outputPass: OutputPass;
  private readonly passes: PipelinePass[];
  private readonly slots = new Map<PassSlot, PipelinePass>();
  private rain?: Rain;
  private isLakeVisible = false;
  private saturationTarget = 1;
  private saturationLerpSpeed = 14;
  private readonly offCameraChange: VoidFunction;
  private readonly offSlowmoChange: VoidFunction;
  private debugView = {
    target: "Scene",
  };
  private debugOutputs: Record<string, Node<"vec4">>;
  private debugLegends: Record<string, string>;
  private debugLegend = { text: "" };
  private debugLegendBinding?: DebugBinding<string>;

  constructor(computePass: ComputePass) {
    const { renderer } = graphics;
    renderer.toneMappingExposure = atmosphere.exposure;

    const terrainBounds = assets.resources.heightfield.shadowBounds;
    const camera = stage.renderCamera;
    this.mainScenePass = new MainScenePass(stage.mainScene);
    this.vsmPass = new VSMPass(
      renderer,
      this.mainScenePass,
      camera,
      terrainBounds,
      atmosphere,
    );
    const shadowedColor = this.vsmPass.apply(this.mainScenePass.output);
    this.sceneColorPass = new TexturePass("Scene color", shadowedColor);
    const sceneColor = this.sceneColorPass.output;
    sceneColor.value.format = RGBFormat;
    sceneColor.value.type = UnsignedInt101111Type;
    this.waterPass = new WaterPass(stage.waterScene);
    this.volumetricLightPass = new VolumetricLightPass(
      this.vsmPass.clipmap,
      this.vsmPass.sampler,
    );

    const volumetricLight = this.volumetricLightPass.output.sample(screenUV);
    const volumetricRadiance = vec4(volumetricLight.rgb, 0);
    const water = this.waterPass.output.sample(screenUV);
    const sceneBehindWater = sceneColor.sample(screenUV);
    const waterColor = mix(sceneBehindWater, vec4(water.rgb, 1), water.a);
    const compositeColor = waterColor.add(volumetricRadiance);
    this.compositePass = new TexturePass("Composite", compositeColor);
    const compositeWithoutWaterColor = shadowedColor.add(volumetricRadiance);
    this.compositeWithoutWaterPass = new TexturePass(
      "Composite",
      compositeWithoutWaterColor,
      { renderTarget: this.compositePass.renderTarget },
    );
    this.rainPass = new RainPass(
      stage.rainScene,
      this.compositePass.renderTarget,
    );
    this.bloomPass = new BloomPass(this.compositePass.output);
    const composite = this.compositePass.output.sample(screenUV);
    const bloom = this.bloomPass.output.sample(screenUV);
    const hdr = composite.add(bloom);
    this.outputPass = new OutputPass(hdr);

    this.passes = [
      { pass: atmosphere.lutPass },
      { pass: computePass },
      { slot: "waterRipples" },
      { pass: this.mainScenePass },
      { pass: this.vsmPass },
      { pass: this.sceneColorPass, when: this.getIsLakeVisible },
      { pass: this.waterPass, when: this.getIsLakeVisible },
      { pass: this.volumetricLightPass },
      { pass: this.compositePass, when: this.getIsLakeVisible },
      { pass: this.compositeWithoutWaterPass, when: this.getIsLakeHidden },
      { pass: this.rainPass, when: this.getIsRainVisible },
      { pass: this.bloomPass },
      { pass: this.outputPass },
    ];
    for (const entry of this.passes)
      if (entry.slot) this.slots.set(entry.slot, entry);

    const directSun = this.mainScenePass.directSun.sample(screenUV);
    const softShadow = this.mainScenePass.softShadow.sample(screenUV);
    this.debugOutputs = {
      Scene: this.outputPass.toneMapped,
      "Direct sun": vec4(directSun.rgb, 1),
      "Shadow softness": vec4(vec3(softShadow.r), 1),
      ...this.vsmPass.createDebugOutputs(),
      "Volumetric light": vec4(volumetricLight.rgb, 1),
    };
    this.debugLegends = this.vsmPass.createDebugLegends();
    if (TOOLING_FLAGS.debug)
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

  private getIsLakeVisible = () => this.isLakeVisible;

  private getIsLakeHidden = () => !this.isLakeVisible;

  private getIsRainVisible = () => !!this.rain?.isVisible;

  private onCameraChange = () => {
    const camera = stage.renderCamera;
    this.mainScenePass.setCamera(camera);
    this.vsmPass.setCamera(camera);
    this.waterPass.setCamera(camera);
  };

  private onSlowmoChange = (isEnabled: boolean) => {
    this.saturationTarget = 1;
    if (isEnabled) this.saturationTarget = 0;
  };

  update(delta: number) {
    atmosphere.update(delta);
    this.rain?.update(delta);
    const { saturation } = this.outputPass;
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
    this.bloomPass.addBindings(bloomFolder);
    const shadowsFolder = rendering.addFolder({
      title: "Shadows",
      expanded: false,
    });
    this.vsmPass.addBindings(shadowsFolder);
    return legendBinding;
  }

  private selectDebugView = () => {
    const { target } = this.debugView;
    const view = this.debugOutputs[target] ?? this.debugOutputs.Scene;
    this.outputPass.show(view);
    this.vsmPass.setDebugView(target);
    const legend = this.debugLegends[target];
    this.debugLegend.text = legend ?? "";
    if (this.debugLegendBinding) this.debugLegendBinding.hidden = !legend;
  };

  setPass(slot: PassSlot, pass: Pass, when?: () => boolean) {
    const entry = this.slots.get(slot);
    if (!entry) throw new Error(`Frame pipeline has no "${slot}" slot`);
    entry.pass = pass;
    entry.when = when;
    return () => {
      if (entry.pass !== pass) return;
      entry.pass = undefined;
      entry.when = undefined;
    };
  }

  setRain(rain: Rain) {
    this.rain = rain;
    return () => {
      if (this.rain === rain) this.rain = undefined;
    };
  }

  async compileAsync() {
    this.vsmPass.prepare();
    atmosphere.lutPass.render();
    this.compositeWithoutWaterPass.render();
    await this.mainScenePass.compileAsync();
    await this.waterPass.compileAsync();
  }

  get mainSceneColorNode() {
    return this.sceneColorPass.output;
  }

  get mainSceneDepthNode() {
    return this.mainScenePass.depth;
  }

  get mainSceneWaterNode() {
    return this.waterPass.output;
  }

  render() {
    const { renderer } = graphics;
    const { toneMapping, outputColorSpace } = renderer;
    renderer.toneMappingExposure = atmosphere.exposure;
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = ColorManagement.workingColorSpace;
    this.isLakeVisible = this.waterPass.hasVisibleSurface();
    this.rain?.setWaterVisible(this.isLakeVisible);
    for (const { pass, when } of this.passes) {
      if (!pass) continue;
      if (when && !when()) continue;
      pass.render();
    }
    renderer.toneMapping = toneMapping;
    renderer.outputColorSpace = outputColorSpace;
  }

  dispose() {
    this.offCameraChange();
    this.offSlowmoChange();
    this.outputPass.dispose();
    this.bloomPass.dispose();
    this.compositeWithoutWaterPass.dispose();
    this.compositePass.dispose();
    this.sceneColorPass.dispose();
    this.volumetricLightPass.dispose();
    this.waterPass.dispose();
    this.vsmPass.dispose();
    this.mainScenePass.dispose();
    atmosphere.dispose();
  }
}
