import { ColorManagement, NoToneMapping } from "three";
import { debugPanel } from "../debug/DebugPanel";
import { TOOLING_FLAGS } from "../debug/toolingFlags";
import { renderDevice } from "./RenderDevice";
import { atmosphere } from "./atmosphere/Atmosphere";
import { ShadowPass } from "./shadows/ShadowPass";
import { computePass } from "./compute/ComputePass";
import { MainScenePass } from "./passes/MainScenePass";
import { SceneColorPass } from "./passes/SceneColorPass";
import { WaterPass } from "./passes/WaterPass";
import { VolumetricFogPass } from "./passes/VolumetricFogPass";
import {
  CompositePass,
  CompositeWithoutWaterPass,
} from "./passes/CompositePass";
// import { RainPass } from "./passes/RainPass";
import { BloomPass } from "./passes/BloomPass";
import { OutputPass } from "./passes/OutputPass";
import { FramePipelineDebug } from "./FramePipelineDebug";
import type { Rain } from "../../world/rain/Rain";

export type Pass = {
  render: VoidFunction;
  dispose: VoidFunction;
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
  private readonly slots = new Map<PassSlot, PipelinePass>();
  private rain?: Rain;
  private isLakeVisible = false;

  init() {
    renderDevice.renderer.toneMappingExposure = atmosphere.exposure;

    const mainScenePass = new MainScenePass();
    const shadowPass = new ShadowPass(mainScenePass);
    const sceneColorPass = new SceneColorPass(mainScenePass, shadowPass);
    const waterPass = new WaterPass();
    const volumetricFogPass = new VolumetricFogPass(shadowPass);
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
    // const rainPass = new RainPass(compositePass);
    const bloomPass = new BloomPass(compositePass);
    const outputPass = new OutputPass(compositePass, bloomPass);

    this.passes = [
      { pass: atmosphere.lutPass },
      { pass: atmosphere.skyCapture },
      { pass: computePass },
      { slot: "water-ripples" },
      { pass: mainScenePass },
      { pass: shadowPass },
      { pass: sceneColorPass, when: this.getIsLakeVisible },
      { pass: waterPass, when: this.getIsLakeVisible },
      { pass: volumetricFogPass },
      { pass: compositePass, when: this.getIsLakeVisible },
      { pass: compositeWithoutWaterPass, when: this.getIsLakeHidden },
      // { pass: rainPass, when: this.getIsRainVisible },
      { pass: bloomPass },
      { pass: outputPass },
    ];
    for (const entry of this.passes)
      if (entry.slot) this.slots.set(entry.slot, entry);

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

  private getIsRainVisible = () => !!this.rain?.isVisible;

  get mainSceneColorNode() {
    return this.sceneColorPass.output;
  }

  get mainSceneDepthNode() {
    return this.mainScenePass.depth;
  }

  get mainSceneWaterNode() {
    return this.waterPass.output;
  }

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

  async warmup() {
    for (const { pass, slot } of this.passes) {
      if (slot || !pass?.warmup) continue;
      await pass.warmup();
    }
  }

  update(delta: number) {
    atmosphere.update(delta);
    this.volumetricFogPass.update(delta);
    this.rain?.update(delta);
    this.outputPass.update(delta);
  }

  render() {
    const { renderer } = renderDevice;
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
    for (const { pass, slot } of this.passes) if (!slot) pass?.dispose();
    atmosphere.dispose();
  }
}

export const framePipeline = new FramePipeline();
