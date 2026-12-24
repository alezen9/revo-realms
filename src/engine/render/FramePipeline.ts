import type { Object3D } from "three";
import { TOOLING_FLAGS } from "../debug/toolingFlags";
import { atmosphere } from "./atmosphere/Atmosphere";
import { computePass } from "./compute/ComputePass";
import { FramePipelineDebug } from "./FramePipelineDebug";
import { BloomPass } from "./passes/BloomPass";
import { CompositePass } from "./passes/CompositePass";
import { MainScenePass } from "./passes/MainScenePass";
import { OutputPass } from "./passes/OutputPass";
import { SceneColorPass } from "./passes/SceneColorPass";
import { VolumetricFogPass } from "./passes/VolumetricFogPass";
import { WaterPass } from "./passes/WaterPass";
import { WeatherPass } from "./passes/WeatherPass";
import { ShadowPass } from "./shadows/ShadowPass";
import { stage } from "./Stage";

export class FramePipeline {
  readonly mainScenePass = new MainScenePass();
  readonly shadowPass = new ShadowPass(this.mainScenePass);
  readonly sceneColorPass = new SceneColorPass(
    this.mainScenePass,
    this.shadowPass,
  );
  readonly waterPass = new WaterPass();
  readonly volumetricFogPass = new VolumetricFogPass(
    this.mainScenePass,
    this.shadowPass,
  );
  readonly compositePass = new CompositePass(
    this.sceneColorPass,
    this.waterPass,
    this.volumetricFogPass,
  );
  readonly weatherPass = new WeatherPass(this.compositePass);
  readonly bloomPass = new BloomPass(this.compositePass);
  readonly outputPass = new OutputPass(this.compositePass, this.bloomPass);

  constructor() {
    if (TOOLING_FLAGS.debug) new FramePipelineDebug(this);
  }

  async compileShaders() {
    const hiddenObjects: Object3D[] = [];
    const cullableObjects: Object3D[] = [];
    for (const scene of stage.scenes)
      scene.traverse((object) => {
        if (!object.visible) hiddenObjects.push(object);
        if (object.frustumCulled) cullableObjects.push(object);
        object.visible = true;
        object.frustumCulled = false;
      });

    await computePass.init();
    await this.mainScenePass.compile();
    await this.waterPass.compile();
    await this.weatherPass.compile();
    this.render();

    for (const object of hiddenObjects) object.visible = false;
    for (const object of cullableObjects) object.frustumCulled = true;
  }

  render() {
    atmosphere.render();
    computePass.render();
    this.mainScenePass.render();
    this.shadowPass.render();
    this.sceneColorPass.render();
    this.waterPass.render();
    this.volumetricFogPass.render();
    this.compositePass.render();
    this.weatherPass.render();
    this.bloomPass.render();
    this.outputPass.render();
  }
}

export const framePipeline = new FramePipeline();
