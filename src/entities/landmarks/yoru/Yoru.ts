import { assets, stage, graphics } from "../../../systems";
import { createSwordCollider } from "../createSwordCollider";
import { placeAtAnchor } from "../placeAtAnchor";
import { config } from "./yoruConfig";
import { debugYoru } from "./yoruDebug";
import { YoruMaterial } from "./YoruMaterial";

export class Yoru {
  constructor() {
    const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };
    const sword = assets.getMesh("yoru", assets.resources.yoruModel);
    placeAtAnchor("yoru", [sword]);
    const material = new YoruMaterial();
    sword.material = material;
    stage.mainScene.add(sword);
    graphics.vsmPass.registerCaster(sword, { id: "yoru", ...shadowSettings });
    createSwordCollider(sword, config.BLADE);
    createSwordCollider(sword, config.GUARD);
    debugYoru(shadowSettings, [material]);
  }
}
