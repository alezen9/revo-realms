import { ColliderDesc } from "@dimforge/rapier3d";
import { Vector3 } from "three";
import { normalMap, texture, uniform, uv } from "three/tsl";
import { placeAtAnchor } from "./placeAtAnchor";
import { getSwordGraveyardFolder } from "./swordGraveyardDebug";
import { landmarks } from "../Landmarks";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { physics } from "../../engine/physics/Physics";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";

const uniforms = {
  uDiffuseScale: uniform(3.75),
  uNormalScale: uniform(1.5),
  uAoScale: uniform(1),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1.5),
};

export class DragonSlayerSword {
  constructor() {
    const { dragonSlayerModel } = assets.resources;
    const sword = assets
      .getMesh("dragon-slayer", dragonSlayerModel)
      .clone(false);
    placeAtAnchor("dragon-slayer", [sword]);
    sword.material = new DragonSlayerSwordMaterial();
    stage.mainScene.add(sword);
    shadowCasters.add(sword);
    surfaceHeight.add(sword);

    landmarks.register({
      name: "Iron Reach",
      icon: "sword",
      position: sword.position,
      arrivalRadius: 20,
    });

    // physics
    sword.geometry.computeBoundingBox();
    const { boundingBox } = sword.geometry;
    if (!boundingBox) return;
    const colliderSize = boundingBox
      .getSize(new Vector3())
      .multiply(sword.scale);
    colliderSize.x *= 0.7;
    const colliderCenter = boundingBox
      .getCenter(new Vector3())
      .multiply(sword.scale)
      .applyQuaternion(sword.quaternion)
      .add(sword.position);
    const colliderDesc = ColliderDesc.cuboid(
      colliderSize.x / 2,
      colliderSize.y / 2,
      colliderSize.z / 2,
    )
      .setTranslation(...colliderCenter.toArray())
      .setRotation(sword.quaternion)
      .setRestitution(0.4);
    physics.addCollider(colliderDesc);

    this.debug();
  }

  private debug() {
    const folder = getSwordGraveyardFolder().addFolder({
      title: "Dragon Slayer",
      expanded: false,
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
    });
    folder.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
    });
    folder.addBinding(uniforms.uAoScale, "value", {
      label: "AO scale",
      min: 0,
    });
    folder.addBinding(uniforms.uMetalnessScale, "value", {
      label: "Metalness scale",
      min: 0,
    });
    folder.addBinding(uniforms.uRoughnessScale, "value", {
      label: "Roughness scale",
      min: 0,
    });
  }
}

class DragonSlayerSwordMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const {
      dragonSlayerSwordDiffuse,
      dragonSlayerSwordNormal,
      dragonSlayerSwordARM,
    } = assets.resources;

    const diffuse = texture(dragonSlayerSwordDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(dragonSlayerSwordNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    const arm = texture(dragonSlayerSwordARM, uv());
    this.aoNode = arm.r.mul(uniforms.uAoScale);
    this.metalnessNode = arm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = arm.g.mul(uniforms.uRoughnessScale);
  }
}
