import type { Physics } from "../../../physics/Physics";
import { ColliderDesc } from "@dimforge/rapier3d";
import { Vector3, type Mesh } from "three";

import { RevoColliderType } from "../../../physics/colliderTypes";

export const createDragonSlayerSwordCollider = (
  physicsWorld: Physics,
  sword: Mesh,
) => {
  sword.geometry.computeBoundingBox();
  const bounds = sword.geometry.boundingBox;
  if (!bounds) throw new Error("Dragon Slayer has no bounding box");

  const colliderSize = bounds.getSize(new Vector3()).multiply(sword.scale);
  colliderSize.x *= 0.7;
  const colliderCenter = bounds
    .getCenter(new Vector3())
    .multiply(sword.scale)
    .applyQuaternion(sword.quaternion)
    .add(sword.position);
  const colliderDesc = ColliderDesc.cuboid(
    colliderSize.x / 2,
    colliderSize.y / 2,
    colliderSize.z / 2,
  )
    .setTranslation(...colliderCenter.toArray())
    .setRotation(sword.quaternion)
    .setRestitution(0.4);
  const collider = physicsWorld.addCollider(colliderDesc);
  collider.userData = {
    type: RevoColliderType.Stone,
  };
  return collider;
};
