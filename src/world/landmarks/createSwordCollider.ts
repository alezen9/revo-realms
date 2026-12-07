import { ColliderDesc } from "@dimforge/rapier3d";
import { Vector3, type Mesh } from "three";
import { physics } from "../../engine/physics/Physics";

type SwordPart = {
  width: number;
  thickness: number;
  height: number;
  base?: number;
};

// the blade runs up the sword's own y axis from its tip at the origin
export const createSwordCollider = (sword: Mesh, part: SwordPart) => {
  const { width, thickness, height, base = 0 } = part;
  const center = new Vector3(0, base + height / 2, 0)
    .applyQuaternion(sword.quaternion)
    .add(sword.position);
  const colliderDesc = ColliderDesc.cuboid(width / 2, height / 2, thickness / 2)
    .setTranslation(...center.toArray())
    .setRotation(sword.quaternion)
    .setRestitution(0.4);
  const collider = physics.addCollider(colliderDesc);
  return collider;
};
