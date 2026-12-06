import type { Assets } from "../../../engine/assets/Assets";
import type { Stage } from "../../../engine/render/Stage";
import type { Physics } from "../../../engine/physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { CampfireFire } from "./CampfireFire";
import { createCampfireColliders } from "./campfireCollider";
import { CampfireMaterial } from "./CampfireMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";

type CampfireDependencies = {
  assets: Assets;
  stage: Stage;
  physicsWorld: Physics;
};

export class Campfire {
  private readonly disposers: VoidFunction[] = [];

  constructor({ assets, stage, physicsWorld }: CampfireDependencies) {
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
    placeAtAnchor(assets, "campfire", [
      campfire,
      fireColliderMesh,
      shortLogColliderMesh,
      longLogColliderMesh,
    ]);
    const material = new CampfireMaterial(
      atmosphere,
      campfireDiffuse,
      campfireNormalRoughness,
    );
    campfire.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(campfire);
    this.disposers.push(campfire.removeFromParent.bind(campfire));
    const shadow = shadowCasters.add(campfire);
    this.disposers.push(shadow.remove);

    const fire = new CampfireFire(stage, fireSprites);
    fire.position.copy(campfire.position).setY(-0.15);
    stage.mainScene.add(fire);
    fire.updateWorldMatrix(true, false);
    this.disposers.push(fire.dispose.bind(fire));

    for (const collider of createCampfireColliders(
      physicsWorld,
      fireColliderMesh,
      shortLogColliderMesh,
      longLogColliderMesh,
    ))
      this.disposers.push(
        physicsWorld.removeCollider.bind(physicsWorld, collider),
      );
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
