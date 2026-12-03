import { config } from "./dragonSlayerSwordConfig";
import { assets, landmarks, stage, graphics } from "../../../systems";
import { placeAtAnchor } from "../placeAtAnchor";
import { createDragonSlayerSwordCollider } from "./dragonSlayerSwordCollider";
import { debugDragonSlayerSword } from "./dragonSlayerSwordDebug";
import { DragonSlayerSwordMaterial } from "./DragonSlayerSwordMaterial";

export class DragonSlayerSword {
  constructor() {
    const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };
    const sword = assets.getMesh(
      "dragon-slayer",
      assets.resources.dragonSlayerModel,
    );
    placeAtAnchor("dragon-slayer", [sword]);
    const material = new DragonSlayerSwordMaterial();
    sword.material = material;
    stage.mainScene.add(sword);
    graphics.vsmPass.registerCaster(sword, {
      id: "dragon-slayer",
      ...shadowSettings,
    });
    createDragonSlayerSwordCollider(sword);

    landmarks.register({
      name: "Sword Graveyard",
      icon: "sword",
      position: sword.position,
      arrivalRadius: 20,
    });
    debugDragonSlayerSword(shadowSettings, [material]);
  }
}
