import { BatchedMesh, Mesh, Vector3 } from "three/webgpu";
import {
  CoefficientCombineRule,
  type Collider,
  ColliderDesc,
  HeightFieldFlags,
  type RigidBody,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import { heightfield } from "./heightfield";
import { TerrainMaterial, terrainUniforms } from "./TerrainMaterial";
import { player } from "../player/Player";
import { realmConfig } from "../realmConfig";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { debugPanel } from "../../engine/debug/DebugPanel";

const { HALF_MAP_SIZE, HEIGHTMAP_GRID_SIZE, MAP_SIZE } = realmConfig;
const HALF_FLOOR_THICKNESS = 0.3;
const KINTOUN_ACTIVATION_THRESHOLD = 2;
const KINTOUN_HALF_SIZE = 2;

export class Terrain {
  readonly collider: Collider;
  private readonly outerTerrain: Mesh;
  private readonly kintoun: RigidBody;
  private readonly kintounPosition = new Vector3();

  constructor() {
    const material = new TerrainMaterial();

    // inner
    const innerTerrain = createInnerTerrainMesh();
    innerTerrain.material = material;
    stage.mainScene.add(innerTerrain);
    surfaceHeight.add(innerTerrain);
    const cellCount = HEIGHTMAP_GRID_SIZE - 1;
    const heightfieldDesc = ColliderDesc.heightfield(
      cellCount,
      cellCount,
      heightfield.samples,
      { x: MAP_SIZE, y: 1, z: MAP_SIZE },
      HeightFieldFlags.FIX_INTERNAL_EDGES,
    )
      .setFriction(1)
      .setFrictionCombineRule(CoefficientCombineRule.Max)
      .setRestitution(0.2)
      .setCollisionGroups(getCollisionGroups("terrain"));
    this.collider = physics.addCollider(heightfieldDesc);

    // outer
    this.outerTerrain = assets.getMesh(
      "terrain-outer",
      assets.resources.terrainModel,
    );
    this.outerTerrain.geometry.computeBoundingSphere();
    this.outerTerrain.geometry.computeBoundingBox();
    this.outerTerrain.material = material;
    stage.mainScene.add(this.outerTerrain);
    surfaceHeight.add(this.outerTerrain);

    // kintoun
    const kintounDesc = RigidBodyDesc.kinematicPositionBased().setTranslation(
      0,
      -20,
      0,
    );
    this.kintoun = physics.addBody(kintounDesc);
    const kintounColliderDesc = ColliderDesc.cuboid(
      KINTOUN_HALF_SIZE,
      HALF_FLOOR_THICKNESS,
      KINTOUN_HALF_SIZE,
    )
      .setFriction(1)
      .setFrictionCombineRule(CoefficientCombineRule.Max)
      .setRestitution(0.2);
    physics.addCollider(kintounColliderDesc, this.kintoun);

    this.debug();
  }

  beforePhysics() {
    const { physicsPosition } = player;
    const isPlayerNearEdgeX =
      HALF_MAP_SIZE - Math.abs(physicsPosition.x) <
      KINTOUN_ACTIVATION_THRESHOLD;
    const isPlayerNearEdgeZ =
      HALF_MAP_SIZE - Math.abs(physicsPosition.z) <
      KINTOUN_ACTIVATION_THRESHOLD;
    if (!isPlayerNearEdgeX && !isPlayerNearEdgeZ) return;
    this.kintounPosition.copy(physicsPosition).setY(-HALF_FLOOR_THICKNESS);
    this.kintoun.setTranslation(this.kintounPosition, true);
  }

  update() {
    const absPlayerX = Math.abs(player.position.x);
    const directionX = Math.sign(player.position.x);
    const absPlayerZ = Math.abs(player.position.z);
    const directionZ = Math.sign(player.position.z);
    const offsetX = Math.max(0, absPlayerX - MAP_SIZE);
    const offsetZ = Math.max(0, absPlayerZ - MAP_SIZE);
    const nextX = offsetX * directionX;
    const nextZ = offsetZ * directionZ;
    const { position } = this.outerTerrain;
    if (position.x === nextX && position.z === nextZ) return;
    position.set(nextX, 0, nextZ);
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Terrain",
      expanded: false,
    });
    const color = folder.addFolder({
      title: "Color",
    });
    color.addBinding(terrainUniforms.uGrassGroundTone, "value", {
      label: "Grass ground tone",
      min: 0,
      max: 2,
      step: 0.01,
    });
    color.addBinding(
      srgbColorTarget(terrainUniforms.uDirtColor.value),
      "value",
      {
        label: "Dirt",
        view: "color",
        color: { type: "float" },
      },
    );
    color.addBinding(
      srgbColorTarget(terrainUniforms.uGravelColor.value),
      "value",
      {
        label: "Gravel",
        view: "color",
        color: { type: "float" },
      },
    );
    color.addBinding(
      srgbColorTarget(terrainUniforms.uSandColor.value),
      "value",
      {
        label: "Sand",
        view: "color",
        color: { type: "float" },
      },
    );
    color.addBinding(
      srgbColorTarget(terrainUniforms.uMudColor.value),
      "value",
      {
        label: "Mud",
        view: "color",
        color: { type: "float" },
      },
    );
    const ground = folder.addFolder({
      title: "Ground",
    });
    ground.addBinding(terrainUniforms.uDirtUvScale, "value", {
      label: "Dirt UV scale",
      min: 4,
      max: 512,
      step: 1,
    });
    ground.addBinding(terrainUniforms.uGravelUvScale, "value", {
      label: "Gravel UV scale",
      min: 4,
      max: 512,
      step: 1,
    });
    ground.addBinding(terrainUniforms.uSandUvScale, "value", {
      label: "Sand UV scale",
      min: 4,
      max: 512,
      step: 1,
    });
    ground.addBinding(terrainUniforms.uMudUvScale, "value", {
      label: "Mud UV scale",
      min: 4,
      max: 512,
      step: 1,
    });
    ground.addBinding(terrainUniforms.uGroundBlendSoftness, "value", {
      label: "Blend softness",
      min: 0.01,
      max: 1,
    });
    const normal = folder.addFolder({
      title: "Normal",
    });
    normal.addBinding(terrainUniforms.uBareNormalScale, "value", {
      label: "Bare ground",
    });
    normal.addBinding(terrainUniforms.uGrassNormalScale, "value", {
      label: "Grass",
    });
    normal.addBinding(terrainUniforms.uWaterNormalScale, "value", {
      label: "Water",
    });
    const caustics = folder.addFolder({
      title: "Caustics",
    });
    caustics.addBinding(terrainUniforms.uCausticsUv1Scale, "value", {
      label: "UV 1 scale",
      min: 0,
      max: 100,
      step: 0.001,
    });
    caustics.addBinding(terrainUniforms.uCausticsUv2Scale, "value", {
      label: "UV 2 scale",
      min: 0,
      max: 100,
      step: 0.001,
    });
    caustics.addBinding(terrainUniforms.uCausticsHighlightScale, "value", {
      label: "Highlight scale",
      min: 0,
      max: 1,
      step: 0.001,
    });
  }
}

const createInnerTerrainMesh = () => {
  const { terrainModel } = assets.resources;
  const terrain = assets.getObject("terrain", terrainModel);
  terrain.updateWorldMatrix(true, true);
  const tiles = terrain.children.filter((tile) => tile instanceof Mesh);
  let vertexCount = 0;
  let indexCount = 0;
  for (const tile of tiles) {
    vertexCount += tile.geometry.attributes.position.count;
    indexCount += tile.geometry.index?.count ?? 0;
  }

  const innerTerrain = new BatchedMesh(tiles.length, vertexCount, indexCount);
  innerTerrain.name = "terrain";
  innerTerrain.perObjectFrustumCulled = true;
  innerTerrain.sortObjects = false;
  for (const tile of tiles) {
    const geometryId = innerTerrain.addGeometry(tile.geometry);
    const instanceId = innerTerrain.addInstance(geometryId);
    innerTerrain.setMatrixAt(instanceId, tile.matrixWorld);
  }
  innerTerrain.computeBoundingSphere();
  return innerTerrain;
};
