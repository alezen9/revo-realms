import { ColliderDesc, RigidBodyDesc } from "@dimforge/rapier3d";
import { Box3, Quaternion, Vector3, type Mesh } from "three";
import {
  Fn,
  mix,
  normalMap,
  normalWorld,
  positionWorld,
  reflectVector,
  roughness,
  texture,
  uniform,
  uv,
} from "three/tsl";
import { assets } from "../../engine/assets/Assets";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { stage } from "../../engine/render/Stage";
import type { DragonBalls } from "../landmarks/DragonBalls";
import type { Terrain } from "../terrain/Terrain";
import { tarsBody, type TarsColumn } from "./TarsBody";
import { TarsOrchestrator } from "./TarsOrchestrator";

const COLUMNS = ["outer-left", "inner-left", "inner-right", "outer-right"];
const FALL_GRAVITY_MULTIPLIER = 3;
const COLUMN_MASS_IN_KILOGRAMS = 8;
const config = { scale: 2.5, hasReflections: true };
const uniforms = {
  uDiffuseScale: uniform(1.5),
  uNormalScale: uniform(1),
  uAoScale: uniform(1),
  uRoughnessScale: uniform(1),
  uMetalnessScale: uniform(1),
  uReflectionStrength: uniform(1.5),
  uReflectionSoftness: uniform(2),
  uEmissionScale: uniform(1.5),
};

type TarsModelColumn = TarsColumn & {
  mesh: Mesh;
  modelOffset: number;
  modelHalfExtents: Vector3;
};

export class Tars {
  private readonly columns: TarsModelColumn[] = [];
  private readonly orchestrator: TarsOrchestrator;

  constructor(terrain: Terrain, dragonBalls: DragonBalls) {
    this.orchestrator = new TarsOrchestrator(dragonBalls);
    const bodyDesc = RigidBodyDesc.kinematicPositionBased();
    bodyDesc.setGravityScale(FALL_GRAVITY_MULTIPLIER);
    tarsBody.rigidBody = physics.addBody(bodyDesc);
    tarsBody.terrainCollider = terrain.collider;
    const material = new TarsMaterial();
    for (const name of COLUMNS) this.addColumn(name, material);
    this.updateScale();
    this.debug(material);
  }

  private addColumn(name: string, material: TarsMaterial) {
    const { tarsModel } = assets.resources;
    const mesh = assets.getMesh(name, tarsModel).clone(false);
    const modelOffset = mesh.position.x;
    mesh.material = material;
    stage.mainScene.add(mesh);
    shadowCasters.add(mesh);
    surfaceHeight.add(mesh);

    // physics
    const box = new Box3().setFromObject(mesh);
    const modelHalfExtents = box.getSize(new Vector3()).divideScalar(2);
    const collisionGroups = getCollisionGroups("tars");
    const colliderDesc = ColliderDesc.cuboid(...modelHalfExtents.toArray())
      .setMass(COLUMN_MASS_IN_KILOGRAMS)
      .setRestitution(0.4)
      .setCollisionGroups(collisionGroups);
    const collider = physics.addCollider(colliderDesc, tarsBody.rigidBody);
    physics.bindPose(collider, mesh);

    const column = {
      mesh,
      modelOffset,
      modelHalfExtents,
      collider,
      halfExtents: modelHalfExtents.clone(),
      sideOffset: modelOffset,
      position: new Vector3(),
      rotation: new Quaternion(),
      pivotHeightShare: 0,
      angle: 0,
      spin: 0,
      shift: new Vector3(),
      liftForPlayerInMeters: 0,
      groundStepInMeters: 0,
    };
    this.columns.push(column);
    tarsBody.columns.push(column);
  }

  beforePhysics() {
    this.orchestrator.beforePhysics();
  }

  private updateScale = () => {
    const { scale } = config;
    for (const column of this.columns) {
      const { mesh, collider, halfExtents } = column;
      mesh.scale.setScalar(scale);
      halfExtents.copy(column.modelHalfExtents).multiplyScalar(scale);
      collider.setHalfExtents(halfExtents);
      column.sideOffset = column.modelOffset * scale;
      column.position.set(column.sideOffset, halfExtents.y, 0);
    }
  };

  private debug(material: TarsMaterial) {
    const folder = debugPanel.world.addFolder({
      title: "TARS",
      expanded: false,
    });
    folder
      .addBinding(config, "scale", { label: "Scale", min: 0.25, max: 3 })
      .on("change", this.updateScale);
    this.orchestrator.debug(folder);
    folder.addBinding(material, "wireframe", { label: "Wireframe" });
    folder
      .addBinding(config, "hasReflections", { label: "Reflections" })
      .on("change", material.updateReflections);
    folder.addBinding(uniforms.uReflectionStrength, "value", {
      label: "Reflection strength",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uReflectionSoftness, "value", {
      label: "Reflection softness",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 4,
    });
    folder.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uAoScale, "value", {
      label: "AO scale",
      min: 0,
      max: 1,
    });
    folder.addBinding(uniforms.uRoughnessScale, "value", {
      label: "Roughness scale",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uMetalnessScale, "value", {
      label: "Metalness scale",
      min: 0,
      max: 1,
    });
    folder.addBinding(uniforms.uEmissionScale, "value", {
      label: "Emission scale",
      min: 0,
      max: 5,
    });
  }
}

const reflection = Fn(() => {
  const sky = atmosphere.sampleReflection(positionWorld, reflectVector);
  const diffuseSky = atmosphere.surfaceIrradiance(normalWorld).div(Math.PI);
  const softness = roughness.mul(uniforms.uReflectionSoftness).clamp();
  return mix(sky, diffuseSky, softness).mul(uniforms.uReflectionStrength);
})();

class TarsMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { tarsDiffuse, tarsNormal, tarsARM, tarsEmissive } = assets.resources;

    const diffuse = texture(tarsDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(tarsNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    // r -> ambient occlusion
    // g -> roughness
    // b -> metalness
    const arm = texture(tarsARM, uv());
    this.aoNode = mix(1, arm.r, uniforms.uAoScale);
    this.roughnessNode = arm.g.mul(uniforms.uRoughnessScale).min(1);
    this.metalnessNode = arm.b.mul(uniforms.uMetalnessScale);

    const emission = texture(tarsEmissive, uv());
    this.emissiveNode = emission.rgb.mul(uniforms.uEmissionScale);

    this.updateReflections();
  }

  updateReflections = () => {
    this.reflectionNode = config.hasReflections ? reflection : undefined;
    this.needsUpdate = true;
  };
}
