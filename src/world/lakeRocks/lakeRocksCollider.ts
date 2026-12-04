import type { Physics } from "../../physics/Physics";
import { ColliderDesc } from "@dimforge/rapier3d";
import type { Mesh } from "three";

import { RevoColliderType } from "../../physics/colliderTypes";

export const createLakeRocksCollider = (physicsWorld: Physics, rock: Mesh) => {
  const { geometry, position, quaternion, scale } = rock;
  const vertices = geometry.getAttribute("position").array;
  const hull = Float32Array.from(vertices, (value) => value * scale.x);
  const colliderDesc = ColliderDesc.convexHull(hull);
  if (!colliderDesc) throw new Error("Surfacing lake rock has no hull");
  colliderDesc.setTranslation(...position.toArray()).setRotation(quaternion);
  const collider = physicsWorld.addCollider(colliderDesc);
  collider.userData = { type: RevoColliderType.Stone };
  return collider;
};
