import { placeAtAnchor } from "../placeAtAnchor";
import { createLeviathanAxeColliders } from "./leviathanAxeCollider";
import { config } from "./leviathanAxeConfig";
import { debugLeviathanAxe } from "./leviathanAxeDebug";
import { LeviathanAxeMaterial } from "./LeviathanAxeMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { physics } from "../../../engine/physics/Physics";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

export class LeviathanAxe {
  private readonly disposers: VoidFunction[] = [];

  constructor() {
    const {
      leviathanAxeModel,
      leviathanAxeDiffuseEmissive,
      leviathanAxeNormal,
      leviathanAxeORM,
    } = assets.resources;
    const axe = assets.getMesh("leviathan-axe", leviathanAxeModel).clone(false);
    placeAtAnchor("leviathan-axe", [axe]);
    const material = new LeviathanAxeMaterial(
      leviathanAxeDiffuseEmissive,
      leviathanAxeNormal,
      leviathanAxeORM,
    );
    axe.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(axe);
    this.disposers.push(axe.removeFromParent.bind(axe));
    const shadow = shadowCasters.add(axe, shadowSettings);
    this.disposers.push(shadow.remove);
    for (const collider of createLeviathanAxeColliders(axe))
      this.disposers.push(physics.removeCollider.bind(physics, collider));
    const folder = debugLeviathanAxe(shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
