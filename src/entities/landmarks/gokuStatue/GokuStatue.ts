import { config } from "./gokuStatueConfig";
import { assets, graphics, landmarks, stage } from "../../../systems";
import { placeAtAnchor } from "../placeAtAnchor";
import { createGokuStatueCollider } from "./gokuStatueCollider";
import { debugGokuStatue } from "./gokuStatueDebug";
import { GokuStatueMaterial } from "./GokuStatueMaterial";

export class GokuStatue {
  private shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

  constructor() {
    const { gokuStatueModel } = assets.resources;
    const gokuStatue = assets.getMesh("goku-statue", gokuStatueModel);
    const collider = assets.getMesh("goku-statue-collider", gokuStatueModel);
    placeAtAnchor("goku-statue", [gokuStatue, collider]);
    const material = new GokuStatueMaterial();
    gokuStatue.material = material;
    stage.mainScene.add(gokuStatue);
    graphics.vsmPass.registerCaster(gokuStatue, {
      id: "goku-statue",
      ...this.shadowSettings,
    });
    createGokuStatueCollider(collider);

    landmarks.register({
      name: "Goku Statue",
      icon: "dragonball",
      position: gokuStatue.position,
      arrivalRadius: 20,
    });
    debugGokuStatue(this.shadowSettings, [material]);
  }
}
