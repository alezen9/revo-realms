import type { Assets } from "../../assets/Assets";
import type { Stage } from "../../rendering/scene/Stage";
import type { Physics } from "../../physics/Physics";
import { Mesh, Vector3 } from "three/webgpu";
import {
  CoefficientCombineRule,
  ColliderDesc,
  type RigidBody,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import { realmConfig } from "../realmConfig";
import { RevoColliderType } from "../../physics/colliderTypes";

import type { TerrainMaterial } from "./TerrainMaterial";

const {
  HALF_FLOOR_THICKNESS,
  HALF_MAP_SIZE,
  KINTOUN_ACTIVATION_THRESHOLD,
  MAP_SIZE,
} = realmConfig;

export class OuterTerrain {
  private outerTerrain: Mesh;
  private kintoun: RigidBody;
  private kintounPosition = new Vector3();
  constructor(
    private readonly assets: Assets,
    stage: Stage,
    private readonly physicsWorld: Physics,
    terrainMaterial: TerrainMaterial,
  ) {
    this.outerTerrain = this.createOuterTerrainMesh();
    this.outerTerrain.material = terrainMaterial;
    this.kintoun = this.createKintoun();
    stage.mainScene.add(this.outerTerrain);
  }

  private createOuterTerrainMesh() {
    const outerTerrain = this.assets.getMesh(
      "terrain-outer",
      this.assets.resources.terrainModel,
    );
    outerTerrain.geometry.computeBoundingSphere();
    outerTerrain.geometry.computeBoundingBox();
    return outerTerrain;
  }

  private createKintoun() {
    const rigidBodyDesc = RigidBodyDesc.kinematicPositionBased().setTranslation(
      0,
      -20,
      0,
    );
    const rigidBody = this.physicsWorld.addBody(rigidBodyDesc);
    const halfSize = 2;
    const colliderDesc = ColliderDesc.cuboid(
      halfSize,
      HALF_FLOOR_THICKNESS,
      halfSize,
    )
      .setFriction(1)
      .setFrictionCombineRule(CoefficientCombineRule.Max)
      .setRestitution(0.2);
    this.physicsWorld.addCollider(colliderDesc, rigidBody).userData = {
      type: RevoColliderType.Terrain,
    };
    return rigidBody;
  }

  private positionKintounUnderPlayer(playerPosition: Vector3) {
    this.kintounPosition.copy(playerPosition).setY(-HALF_FLOOR_THICKNESS);
    this.kintoun.setTranslation(this.kintounPosition, true);
  }

  beforePhysics(playerPosition: Vector3) {
    const isPlayerNearEdgeX =
      HALF_MAP_SIZE - Math.abs(playerPosition.x) < KINTOUN_ACTIVATION_THRESHOLD;
    const isPlayerNearEdgeZ =
      HALF_MAP_SIZE - Math.abs(playerPosition.z) < KINTOUN_ACTIVATION_THRESHOLD;
    if (isPlayerNearEdgeX || isPlayerNearEdgeZ) {
      this.positionKintounUnderPlayer(playerPosition);
    }
  }

  update(playerPosition: Vector3) {
    const outerTerrainThreshold = MAP_SIZE;
    const absPlayerX = Math.abs(playerPosition.x);
    const directionX = Math.sign(playerPosition.x);
    const absPlayerZ = Math.abs(playerPosition.z);
    const directionZ = Math.sign(playerPosition.z);
    const offsetX = Math.max(0, absPlayerX - outerTerrainThreshold);
    const offsetZ = Math.max(0, absPlayerZ - outerTerrainThreshold);
    const nextX = offsetX * directionX;
    const nextZ = offsetZ * directionZ;
    if (
      this.outerTerrain.position.x === nextX &&
      this.outerTerrain.position.z === nextZ
    )
      return;
    this.outerTerrain.position.set(nextX, 0, nextZ);
  }
}
