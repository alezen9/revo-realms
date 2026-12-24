import { ColliderDesc } from "@dimforge/rapier3d";
import { Vector3, type Mesh } from "three";
import { normalMap, texture, uv } from "three/tsl";
import { placeAtAnchor } from "../placeAtAnchor";
import { CampfireFire } from "./CampfireFire";
import { landmarks } from "../../Landmarks";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../../engine/render/SurfaceHeight";
import { physics } from "../../../engine/physics/Physics";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";

export class Campfire {
  private readonly fire = new CampfireFire();

  constructor() {
    const { campfireModel } = assets.resources;
    const campfire = assets.getMesh("campfire", campfireModel).clone(false);
    const fireCollider = assets
      .getMesh("fire-collider", campfireModel)
      .clone(false);
    const shortLogCollider = assets
      .getMesh("log-short-collider", campfireModel)
      .clone(false);
    const longLogCollider = assets
      .getMesh("log-long-collider", campfireModel)
      .clone(false);
    placeAtAnchor("campfire", [
      campfire,
      fireCollider,
      shortLogCollider,
      longLogCollider,
    ]);
    campfire.material = new CampfireMaterial();
    stage.mainScene.add(campfire);
    shadowCasters.add(campfire);
    surfaceHeight.add(campfire);

    landmarks.register({
      name: "Ember Nook",
      icon: "fire",
      position: campfire.position,
      arrivalRadius: 15,
    });

    this.fire.position.copy(campfire.position).setY(-0.15);
    stage.mainScene.add(this.fire);
    this.fire.updateWorldMatrix(true, false);

    // physics
    const fireSize = getColliderSize(fireCollider);
    const fireColliderDesc = ColliderDesc.ball(0.5 * fireSize.x)
      .setTranslation(...fireCollider.position.toArray())
      .setRotation(fireCollider.quaternion)
      .setRestitution(0.4);
    physics.addCollider(fireColliderDesc);
    createLogCollider(shortLogCollider);
    createLogCollider(longLogCollider);
  }

  update() {
    this.fire.update();
  }
}

class CampfireMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { campfireDiffuse, campfireNormalRoughness } = assets.resources;

    const diffuse = texture(campfireDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(2);

    const normalRoughness = texture(campfireNormalRoughness, uv());
    this.normalNode = normalMap(normalRoughness.rgb);
    this.roughnessNode = normalRoughness.a;
  }
}

const getColliderSize = (collider: Mesh) => {
  const size = new Vector3();
  collider.geometry.boundingBox?.getSize(size);
  const { x, y, z } = collider.scale;
  const scale = new Vector3(Math.abs(x), Math.abs(y), Math.abs(z));
  return size.multiply(scale);
};

const createLogCollider = (log: Mesh) => {
  const size = getColliderSize(log);
  const radius = 0.5 * Math.max(size.x, size.z);
  const colliderDesc = ColliderDesc.cylinder(0.5 * size.y, radius)
    .setTranslation(...log.position.toArray())
    .setRotation(log.quaternion)
    .setRestitution(0.5);
  physics.addCollider(colliderDesc);
};
