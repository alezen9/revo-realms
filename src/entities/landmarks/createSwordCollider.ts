import { ColliderDesc } from "@dimforge/rapier3d";
import { Vector3, type Mesh } from "three";
import { physicsWorld } from "../../systems";
import { RevoColliderType } from "../../systems/physics/colliderTypes";

type BladeSize = { width: number; thickness: number; height: number };

// the blade runs up the sword's own y axis from its tip at the origin
export const createSwordCollider = (sword: Mesh, blade: BladeSize) => {
  const center = new Vector3(0, blade.height / 2, 0)
    .applyQuaternion(sword.quaternion)
    .add(sword.position);
  const colliderDesc = ColliderDesc.cuboid(
    blade.width / 2,
    blade.height / 2,
    blade.thickness / 2,
  )
    .setTranslation(...center.toArray())
    .setRotation(sword.quaternion)
    .setRestitution(0.4);
  const collider = physicsWorld.world.createCollider(colliderDesc);
  collider.userData = {
    type: RevoColliderType.Stone,
  };
};
