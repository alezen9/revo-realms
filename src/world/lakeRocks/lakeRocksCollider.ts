import { ColliderDesc } from "@dimforge/rapier3d";
import type { Mesh } from "three";
import { physics } from "../../engine/physics/Physics";

export const createLakeRocksCollider = (rock: Mesh) => {
  const { geometry, position, quaternion, scale } = rock;
  const vertices = geometry.getAttribute("position").array;
  const hull = Float32Array.from(vertices, (value) => value * scale.x);
  const colliderDesc = ColliderDesc.convexHull(hull);
  if (!colliderDesc) throw new Error("Surfacing lake rock has no hull");
  colliderDesc.setTranslation(...position.toArray()).setRotation(quaternion);
  const collider = physics.addCollider(colliderDesc);
  return collider;
};
