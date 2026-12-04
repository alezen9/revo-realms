import type { Physics } from "../../../physics/Physics";
import { ColliderDesc } from "@dimforge/rapier3d";
import type { Mesh } from "three";

import { RevoColliderType } from "../../../physics/colliderTypes";

export const createGokuStatueCollider = (
  physicsWorld: Physics,
  collider: Mesh,
) => {
  const hx = 0.5 * collider.scale.x;
  const hy = 0.5 * collider.scale.y;
  const hz = 0.5 * collider.scale.z;
  const colliderDesc = ColliderDesc.cuboid(hx, hy, hz)
    .setTranslation(...collider.position.toArray())
    .setRotation(collider.quaternion)
    .setRestitution(0.4);
  const bodyCollider = physicsWorld.addCollider(colliderDesc);
  bodyCollider.userData = {
    type: RevoColliderType.Stone,
  };
  return bodyCollider;
};
