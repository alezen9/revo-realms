import { ColorManagement, NoToneMapping } from "three";
import { debugPanel } from "../debug/DebugPanel";
import { TOOLING_FLAGS } from "../debug/toolingFlags";
import { renderDevice } from "./RenderDevice";
import { atmosphere } from "./atmosphere/Atmosphere";
import { ShadowPass } from "./shadows/ShadowPass";
import { computePass } from "./compute/ComputePass";
import { surfaceHeight } from "./SurfaceHeight";
import { MainScenePass } from "./passes/MainScenePass";
import { SceneColorPass } from "./passes/SceneColorPass";
import { WaterPass } from "./passes/WaterPass";
import { VolumetricFogPass } from "./passes/VolumetricFogPass";
import {
  CompositePass,
  CompositeWithoutWaterPass,
} from "./passes/CompositePass";
import { WeatherPass } from "./passes/WeatherPass";
import { BloomPass } from "./passes/BloomPass";
import { OutputPass } from "./passes/OutputPass";
import { FramePipelineDebug } from "./FramePipelineDebug";

export type Pass = {
  render: VoidFunction;
  warmup?: () => void | Promise<void>;
};

export type PassSlot = "water-ripples";

type PipelinePass = {
  pass?: Pass;
  slot?: PassSlot;
  when?: () => boolean;
};

export class FramePipeline {
  shadowPass!: ShadowPass;
  private mainScenePass!: MainScenePass;
  private sceneColorPass!: SceneColorPass;
  private waterPass!: WaterPass;
  private outputPass!: OutputPass;
  private volumetricFogPass!: VolumetricFogPass;
  private passes: PipelinePass[] = [];
  private readonly slots: Record<PassSlot, PipelinePass> = {
    "water-ripples": { slot: "water-ripples" },
  };
  private isLakeVisible = false;

  init() {
    const mainScenePass = new MainScenePass();
    const shadowPass = new ShadowPass(mainScenePass);
    const sceneColorPass = new SceneColorPass(mainScenePass, shadowPass);
    const waterPass = new WaterPass();
    const volumetricFogPass = new VolumetricFogPass(mainScenePass, shadowPass);
    const compositePass = new CompositePass(
      sceneColorPass,
      waterPass,
      volumetricFogPass,
    );
    const compositeWithoutWaterPass = new CompositeWithoutWaterPass(
      sceneColorPass,
      volumetricFogPass,
      compositePass,
    );
    const weatherPass = new WeatherPass(compositePass);
    const bloomPass = new BloomPass(compositePass);
    const outputPass = new OutputPass(compositePass, bloomPass);

    this.passes = [
      { pass: atmosphere },
      { pass: computePass },
      this.slots["water-ripples"],
      { pass: surfaceHeight, when: weatherPass.hasVisibleObject },
      { pass: mainScenePass },
      { pass: shadowPass },
      { pass: sceneColorPass, when: this.getIsLakeVisible },
      { pass: waterPass, when: this.getIsLakeVisible },
      { pass: volumetricFogPass },
      { pass: compositePass, when: this.getIsLakeVisible },
      { pass: compositeWithoutWaterPass, when: this.getIsLakeHidden },
      { pass: weatherPass, when: weatherPass.hasVisibleObject },
      { pass: bloomPass },
      { pass: outputPass },
    ];

    this.shadowPass = shadowPass;
    this.mainScenePass = mainScenePass;
    this.sceneColorPass = sceneColorPass;
    this.waterPass = waterPass;
    this.outputPass = outputPass;
    this.volumetricFogPass = volumetricFogPass;

    if (TOOLING_FLAGS.debug)
      new FramePipelineDebug(debugPanel.rendering, {
        mainScenePass,
        shadowPass,
        volumetricFogPass,
        bloomPass,
        outputPass,
      });
  }

  private getIsLakeVisible = () => this.isLakeVisible;

  private getIsLakeHidden = () => !this.isLakeVisible;

  get mainSceneColorNode() {
    return this.sceneColorPass.output;
  }

  get mainSceneDepthNode() {
    return this.mainScenePass.depth;
  }

  setPass(slot: PassSlot, pass: Pass, when?: () => boolean) {
    const entry = this.slots[slot];
    entry.pass = pass;
    entry.when = when;
  }

  async warmup() {
    for (const { pass, slot } of this.passes) {
      if (slot || !pass?.warmup) continue;
      await pass.warmup();
    }
  }

  update() {
    atmosphere.update();
    this.volumetricFogPass.update();
    this.outputPass.update();
  }

  render() {
    const { renderer } = renderDevice;
    const { toneMapping, outputColorSpace } = renderer;
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = ColorManagement.workingColorSpace;
    this.isLakeVisible = this.waterPass.hasVisibleSurface();
    for (const { pass, when } of this.passes) {
      if (!pass) continue;
      if (when && !when()) continue;
      pass.render();
    }
    renderer.toneMapping = toneMapping;
    renderer.outputColorSpace = outputColorSpace;
  }
}

export const framePipeline = new FramePipeline();
