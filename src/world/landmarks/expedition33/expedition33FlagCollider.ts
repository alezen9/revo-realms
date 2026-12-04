import type { Physics } from "../../../physics/Physics";
import { ColliderDesc } from "@dimforge/rapier3d";
import type { Quaternion, Vector3 } from "three";

import { RevoColliderType } from "../../../physics/colliderTypes";

export const createExpedition33FlagCollider = (
  physicsWorld: Physics,
  origin: Vector3,
  staffQuaternion: Quaternion,
  staffAxis: Vector3,
  staffSize: Vector3,
) => {
  const height = staffSize.y;
  const radius = staffSize.x / 2;
  const translation = origin.clone().addScaledVector(staffAxis, height / 2);
  const colliderDesc = ColliderDesc.cylinder(height / 2, radius)
    .setTranslation(translation.x, translation.y, translation.z)
    .setRotation(staffQuaternion)
    .setRestitution(0.4);
  const collider = physicsWorld.addCollider(colliderDesc);
  collider.userData = {
    type: RevoColliderType.Stone,
  };
  return collider;
};
