import { placeAtAnchor } from "../placeAtAnchor";
import { createSwordCollider } from "../createSwordCollider";
import { config } from "./yoruConfig";
import { debugYoru } from "./yoruDebug";
import { YoruMaterial } from "./YoruMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { physics } from "../../../engine/physics/Physics";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

export class Yoru {
  private readonly disposers: VoidFunction[] = [];

  constructor() {
    const { yoruModel, yoruDiffuse, yoruNormal, yoruARM } = assets.resources;
    const sword = assets.getMesh("yoru", yoruModel).clone(false);
    placeAtAnchor("yoru", [sword]);
    const material = new YoruMaterial(yoruDiffuse, yoruNormal, yoruARM);
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    const shadow = shadowCasters.add(sword, shadowSettings);
    this.disposers.push(shadow.remove);
    const bladeCollider = createSwordCollider(sword, config.BLADE);
    this.disposers.push(physics.removeCollider.bind(physics, bladeCollider));
    const guardCollider = createSwordCollider(sword, config.GUARD);
    this.disposers.push(physics.removeCollider.bind(physics, guardCollider));
    const folder = debugYoru(shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
