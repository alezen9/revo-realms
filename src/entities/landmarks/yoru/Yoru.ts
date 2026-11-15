import { assets, stage, graphics } from "../../../systems";
import { createSwordCollider } from "../createSwordCollider";
import { placeAtAnchor } from "../placeAtAnchor";
import { config } from "./yoruConfig";
import { debugYoru } from "./yoruDebug";
import { YoruMaterial } from "./YoruMaterial";

export class Yoru {
  constructor() {
    const sword = assets.getMesh("yoru", assets.resources.yoruModel);
    placeAtAnchor("yoru", [sword]);
    const material = new YoruMaterial();
    sword.material = material;
    stage.mainScene.add(sword);
    graphics.vsmPass.registerCaster(sword);
    createSwordCollider(sword, config.BLADE);
    createSwordCollider(sword, config.GUARD);
    debugYoru([material]);
  }
}
