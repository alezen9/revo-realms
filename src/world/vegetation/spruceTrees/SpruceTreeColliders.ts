import { ColliderDesc, type Collider } from "@dimforge/rapier3d";
import { Matrix4, Quaternion, Vector3 } from "three";
import type { Physics } from "../../../physics/Physics";
import { RevoColliderType } from "../../../physics/colliderTypes";

const COLLIDER_TILE_METERS = 128;
const COLLIDER_RETAIN_METERS = 32;

type ColliderTile = {
  minX: number;
  minZ: number;
  descriptors: ColliderDesc[];
  colliders: Collider[];
};

export class SpruceTreeColliders {
  private readonly tiles = new Map<string, ColliderTile>();

  constructor(
    private readonly physics: Physics,
    colliderMatrix: Matrix4,
    matrices: Float32Array,
  ) {
    const position = new Vector3();
    const quaternion = new Quaternion();
    const size = new Vector3();
    const matrix = new Matrix4();
    for (let offset = 0; offset < matrices.length; offset += 16) {
      matrix
        .fromArray(matrices, offset)
        .multiply(colliderMatrix)
        .decompose(position, quaternion, size);
      const { x, y, z } = position;
      const tileX = Math.floor(x / COLLIDER_TILE_METERS);
      const tileZ = Math.floor(z / COLLIDER_TILE_METERS);
      const key = `${tileX},${tileZ}`;
      let tile = this.tiles.get(key);
      if (!tile) {
        tile = {
          minX: tileX * COLLIDER_TILE_METERS,
          minZ: tileZ * COLLIDER_TILE_METERS,
          descriptors: [],
          colliders: [],
        };
        this.tiles.set(key, tile);
      }
      const radius = size.x / 2;
      tile.descriptors.push(
        ColliderDesc.capsule(size.y / 2 - radius, radius)
          .setTranslation(x, y, z)
          .setRotation(quaternion)
          .setRestitution(0.5),
      );
    }
  }

  update({ x, z }: Vector3) {
    for (const tile of this.tiles.values()) {
      const { minX, minZ, colliders, descriptors } = tile;
      const isActive = colliders.length > 0;
      const reach =
        COLLIDER_TILE_METERS + (isActive ? COLLIDER_RETAIN_METERS : 0);
      const isNear =
        x >= minX - reach &&
        x <= minX + COLLIDER_TILE_METERS + reach &&
        z >= minZ - reach &&
        z <= minZ + COLLIDER_TILE_METERS + reach;
      if (isActive && !isNear) this.remove(tile);
      if (isActive || !isNear) continue;
      for (const descriptor of descriptors) {
        const collider = this.physics.addCollider(descriptor);
        collider.userData = { type: RevoColliderType.Wood };
        colliders.push(collider);
      }
    }
  }

  private remove({ colliders }: ColliderTile) {
    for (const collider of colliders) this.physics.removeCollider(collider);
    colliders.length = 0;
  }

  dispose = () => {
    for (const tile of this.tiles.values()) this.remove(tile);
    this.tiles.clear();
  };
}
