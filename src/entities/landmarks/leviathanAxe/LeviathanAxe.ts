import { config } from "./leviathanAxeConfig";
import { assets, graphics, landmarks, stage } from "../../../systems";
import { placeAtAnchor } from "../placeAtAnchor";
import { createLeviathanAxeColliders } from "./leviathanAxeCollider";
import { debugLeviathanAxe } from "./leviathanAxeDebug";
import { LeviathanAxeMaterial } from "./LeviathanAxeMaterial";

export class LeviathanAxe {
  constructor() {
    const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };
    const axe = assets.getMesh(
      "leviathan-axe",
      assets.resources.leviathanAxeModel,
    );
    placeAtAnchor("leviathan-axe", [axe]);
    const material = new LeviathanAxeMaterial();
    axe.material = material;

    stage.mainScene.add(axe);
    graphics.vsmPass.registerCaster(axe, {
      id: "leviathan-axe",
      ...shadowSettings,
    });
    createLeviathanAxeColliders(axe);

    landmarks.register({
      name: "Leviathan Axe",
      icon: "axe",
      position: axe.position,
      arrivalRadius: 20,
    });
    debugLeviathanAxe(shadowSettings, [material]);
  }
}
