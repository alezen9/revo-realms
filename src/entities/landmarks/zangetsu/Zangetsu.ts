import { assets, stage, graphics } from "../../../systems";
import { createSwordCollider } from "../createSwordCollider";
import { placeAtAnchor } from "../placeAtAnchor";
import { config } from "./zangetsuConfig";
import { debugZangetsu } from "./zangetsuDebug";
import { ZangetsuMaterial } from "./ZangetsuMaterial";

export class Zangetsu {
  constructor() {
    const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };
    const sword = assets.getMesh("zangetsu", assets.resources.zangetsuModel);
    placeAtAnchor("zangetsu", [sword]);
    const material = new ZangetsuMaterial();
    sword.material = material;
    stage.mainScene.add(sword);
    graphics.vsmPass.registerCaster(sword, {
      id: "zangetsu",
      ...shadowSettings,
    });
    createSwordCollider(sword, config.BLADE);
    debugZangetsu(shadowSettings, [material]);
  }
}
