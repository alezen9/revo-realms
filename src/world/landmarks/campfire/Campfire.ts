import { placeAtAnchor } from "../placeAtAnchor";
import { CampfireFire } from "./CampfireFire";
import { createCampfireColliders } from "./campfireCollider";
import { CampfireMaterial } from "./CampfireMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { physics } from "../../../engine/physics/Physics";

export class Campfire {
  private readonly disposers: VoidFunction[] = [];

  constructor() {
    const {
      campfireModel,
      campfireDiffuse,
      campfireNormalRoughness,
      fireSprites,
    } = assets.resources;
    const campfire = assets.getMesh("campfire", campfireModel).clone(false);
    const fireColliderMesh = assets
      .getMesh("fire-collider", campfireModel)
      .clone(false);
    const shortLogColliderMesh = assets
      .getMesh("log-short-collider", campfireModel)
      .clone(false);
    const longLogColliderMesh = assets
      .getMesh("log-long-collider", campfireModel)
      .clone(false);
    placeAtAnchor("campfire", [
      campfire,
      fireColliderMesh,
      shortLogColliderMesh,
      longLogColliderMesh,
    ]);
    const material = new CampfireMaterial(
      campfireDiffuse,
      campfireNormalRoughness,
    );
    campfire.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(campfire);
    this.disposers.push(campfire.removeFromParent.bind(campfire));
    const shadow = shadowCasters.add(campfire);
    this.disposers.push(shadow.remove);

    const fire = new CampfireFire(fireSprites);
    fire.position.copy(campfire.position).setY(-0.15);
    stage.mainScene.add(fire);
    fire.updateWorldMatrix(true, false);
    this.disposers.push(fire.dispose.bind(fire));

    for (const collider of createCampfireColliders(
      fireColliderMesh,
      shortLogColliderMesh,
      longLogColliderMesh,
    ))
      this.disposers.push(physics.removeCollider.bind(physics, collider));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
