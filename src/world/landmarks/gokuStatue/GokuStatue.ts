import { placeAtAnchor } from "../placeAtAnchor";
import { createGokuStatueCollider } from "./gokuStatueCollider";
import { config } from "./gokuStatueConfig";
import { debugGokuStatue } from "./gokuStatueDebug";
import { GokuStatueMaterial } from "./GokuStatueMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { physics } from "../../../engine/physics/Physics";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

export class GokuStatue {
  private readonly disposers: VoidFunction[] = [];

  constructor() {
    const { gokuStatueModel, concreteDiffuse, concreteNormal } =
      assets.resources;
    const statue = assets.getMesh("goku-statue", gokuStatueModel).clone(false);
    const collider = assets
      .getMesh("goku-statue-collider", gokuStatueModel)
      .clone(false);
    placeAtAnchor("goku-statue", [statue, collider]);
    const material = new GokuStatueMaterial(concreteDiffuse, concreteNormal);
    statue.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(statue);
    this.disposers.push(statue.removeFromParent.bind(statue));
    const shadow = shadowCasters.add(statue, shadowSettings);
    this.disposers.push(shadow.remove);
    const physicsCollider = createGokuStatueCollider(collider);
    this.disposers.push(physics.removeCollider.bind(physics, physicsCollider));
    const folder = debugGokuStatue(shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
