import { ColliderDesc, RigidBodyDesc } from "@dimforge/rapier3d";
import { Box3, Quaternion, Vector3 } from "three";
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
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "./TarsBody";
import { TarsOrchestrator } from "./TarsOrchestrator";

const COLUMN_NAMES = ["outer-left", "inner-left", "inner-right", "outer-right"];
const COLUMN_MASS_IN_KILOGRAMS = 8;
const GRAVITY_FACTOR = 3;
const MODEL_SCALE = 2.5;
const config = { hasReflections: true };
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

export class Tars {
  private readonly orchestrator: TarsOrchestrator;

  constructor(terrain: Terrain, dragonBalls: DragonBalls) {
    this.orchestrator = new TarsOrchestrator(dragonBalls);
    const { x, y, z } = tarsBody.position;
    const bodyDesc = RigidBodyDesc.kinematicPositionBased()
      .setTranslation(x, y, z)
      .setGravityScale(GRAVITY_FACTOR);
    tarsBody.rigidBody = physics.addBody(bodyDesc);
    tarsBody.terrainCollider = terrain.collider;
    const material = new TarsMaterial();
    for (const name of COLUMN_NAMES) this.addColumn(name, material);
    this.debug(material);
  }

  private addColumn(name: string, material: TarsMaterial) {
    const { tarsModel } = assets.resources;
    const mesh = assets.getMesh(name, tarsModel).clone(false);
    const sideOffsetInMeters = mesh.position.x * MODEL_SCALE;
    mesh.scale.setScalar(MODEL_SCALE);
    mesh.material = material;
    stage.mainScene.add(mesh);
    shadowCasters.add(mesh);
    surfaceHeight.add(mesh);

    // physics
    const box = new Box3().setFromObject(mesh);
    const halfExtents = box.getSize(new Vector3()).divideScalar(2);
    const colliderDesc = ColliderDesc.cuboid(...halfExtents.toArray())
      .setMass(COLUMN_MASS_IN_KILOGRAMS)
      .setRestitution(0.4)
      .setCollisionGroups(getCollisionGroups("tars"));
    const collider = physics.addCollider(colliderDesc, tarsBody.rigidBody);
    physics.bindPose(collider, mesh);

    tarsBody.columns.push({
      collider,
      halfExtents,
      sideOffsetInMeters,
      position: new Vector3(sideOffsetInMeters, halfExtents.y, 0),
      rotation: new Quaternion(),
      pivotHeightFactor: PIVOT_HEIGHT_FACTORS.hip,
      swingInRadians: 0,
      twistInRadians: 0,
      shift: new Vector3(),
      liftForPlayerInMeters: 0,
      groundRiseInMeters: 0,
      isStanding: false,
      lastFootPosition: new Vector3(),
    });
  }

  beforePhysics() {
    this.orchestrator.beforePhysics();
  }

  private debug(material: TarsMaterial) {
    const folder = debugPanel.world.addFolder({
      title: "TARS",
      expanded: false,
    });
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
