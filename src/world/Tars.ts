import { ColliderDesc, type Collider } from "@dimforge/rapier3d";
import { Box3, Group, Vector3, type Mesh } from "three";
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
import { assets } from "../engine/assets/Assets";
import { debugPanel } from "../engine/debug/DebugPanel";
import { physics } from "../engine/physics/Physics";
import { atmosphere } from "../engine/render/atmosphere/Atmosphere";
import { RevoStandardMaterial } from "../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../engine/render/SurfaceHeight";
import { stage } from "../engine/render/Stage";

const COLUMNS = ["outer-left", "inner-left", "inner-right", "outer-right"];
const config = { scale: 2.5, hasReflections: true };
const uniforms = {
  uDiffuseScale: uniform(1.5),
  uNormalScale: uniform(1),
  uAoScale: uniform(1),
  uRoughnessScale: uniform(1),
  uMetalnessScale: uniform(1),
  uReflectionStrength: uniform(1.5),
  uReflectionSoftness: uniform(1),
  uEmissionScale: uniform(8),
};

export class Tars {
  private readonly root = new Group();
  private readonly columns: { mesh: Mesh; size: Vector3 }[] = [];
  private readonly colliders: Collider[] = [];

  constructor() {
    const { tarsModel } = assets.resources;
    const material = new TarsMaterial();
    for (const name of COLUMNS) {
      const mesh = assets.getMesh(name, tarsModel).clone(false);
      mesh.material = material;
      const size = new Box3().setFromObject(mesh).getSize(new Vector3());
      this.columns.push({ mesh, size });
      this.root.add(mesh);
      shadowCasters.add(mesh);
      surfaceHeight.add(mesh);
    }

    this.root.position.set(44, 0, 43.5);
    this.root.rotation.y = 0.5;
    stage.mainScene.add(this.root);
    this.updateScale();
    this.debug(material);
  }

  private updateScale = () => {
    const { scale } = config;
    this.root.scale.setScalar(scale);
    for (const collider of this.colliders) physics.removeCollider(collider);
    this.colliders.length = 0;

    for (const { mesh, size } of this.columns) {
      const center = mesh.getWorldPosition(new Vector3());
      const halfExtents = size.clone().multiplyScalar(scale / 2);
      const desc = ColliderDesc.cuboid(...halfExtents.toArray())
        .setTranslation(...center.toArray())
        .setRotation(this.root.quaternion)
        .setRestitution(0.4);
      this.colliders.push(physics.addCollider(desc));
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
      max: 20,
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
