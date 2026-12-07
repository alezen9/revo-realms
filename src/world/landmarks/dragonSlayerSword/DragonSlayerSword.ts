import { placeAtAnchor } from "../placeAtAnchor";
import { createDragonSlayerSwordCollider } from "./dragonSlayerSwordCollider";
import { config } from "./dragonSlayerSwordConfig";
import { debugDragonSlayerSword } from "./dragonSlayerSwordDebug";
import { DragonSlayerSwordMaterial } from "./DragonSlayerSwordMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { physics } from "../../../engine/physics/Physics";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

export class DragonSlayerSword {
  private readonly disposers: VoidFunction[] = [];

  constructor() {
    const {
      dragonSlayerModel,
      dragonSlayerSwordDiffuse,
      dragonSlayerSwordNormal,
      dragonSlayerSwordARM,
    } = assets.resources;
    const sword = assets
      .getMesh("dragon-slayer", dragonSlayerModel)
      .clone(false);
    placeAtAnchor("dragon-slayer", [sword]);
    const material = new DragonSlayerSwordMaterial(
      dragonSlayerSwordDiffuse,
      dragonSlayerSwordNormal,
      dragonSlayerSwordARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    const shadow = shadowCasters.add(sword, shadowSettings);
    this.disposers.push(shadow.remove);
    const physicsCollider = createDragonSlayerSwordCollider(sword);
    this.disposers.push(physics.removeCollider.bind(physics, physicsCollider));
    const folder = debugDragonSlayerSword(shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
