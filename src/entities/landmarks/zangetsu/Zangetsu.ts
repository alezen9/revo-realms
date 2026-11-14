import { assets, stage, graphics } from "../../../systems";
import { createSwordCollider } from "../createSwordCollider";
import { placeAtAnchor } from "../placeAtAnchor";
import { config } from "./zangetsuConfig";
import { debugZangetsu } from "./zangetsuDebug";
import { ZangetsuMaterial } from "./ZangetsuMaterial";

export class Zangetsu {
  constructor() {
    const sword = assets.getMesh("zangetsu", assets.resources.zangetsuModel);
    placeAtAnchor("zangetsu", [sword]);
    sword.material = new ZangetsuMaterial();
    stage.mainScene.add(sword);
    graphics.vsmPass.registerCaster(sword);
    createSwordCollider(sword, config.BLADE);
    debugZangetsu();
  }
}
