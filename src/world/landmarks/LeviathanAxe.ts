import { ColliderDesc } from "@dimforge/rapier3d";
import { Quaternion, Vector3 } from "three";
import { color, normalMap, texture, uniform, uv } from "three/tsl";
import { placeAtAnchor } from "./placeAtAnchor";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import {
  shadowCasters,
  type ShadowCaster,
} from "../../engine/render/shadows/casters/ShadowCasters";
import { physics } from "../../engine/physics/Physics";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const uniforms = {
  uDiffuseScale: uniform(4),
  uNormalScale: uniform(1.25),
  uAoScale: uniform(0.75),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1.5),
  uEmissionScale: uniform(20),
};

const shadowSettings = { depthBias: 0 };

export class LeviathanAxe {
  constructor() {
    const { leviathanAxeModel } = assets.resources;
    const axe = assets.getMesh("leviathan-axe", leviathanAxeModel).clone(false);
    placeAtAnchor("leviathan-axe", [axe]);
    axe.material = new LeviathanAxeMaterial();
    stage.mainScene.add(axe);
    const shadow = shadowCasters.add(axe, shadowSettings);

    // physics
    const scale = axe.scale.x;
    const headPosition = new Vector3(0.1, 0.05, 0)
      .multiplyScalar(scale)
      .applyQuaternion(axe.quaternion)
      .add(axe.position);
    const headRotation = new Quaternion()
      .setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 5)
      .premultiply(axe.quaternion);
    const headColliderDesc = ColliderDesc.cuboid(
      0.4 * scale,
      0.6 * scale,
      0.12 * scale,
    )
      .setTranslation(...headPosition.toArray())
      .setRotation(headRotation)
      .setRestitution(0.4);
    physics.addCollider(headColliderDesc);

    const handlePosition = new Vector3(-1.5, -0.75, 0)
      .multiplyScalar(scale)
      .applyQuaternion(axe.quaternion)
      .add(axe.position);
    const handleRotation = new Quaternion()
      .setFromAxisAngle(new Vector3(0, 0, 1), 0.5 - Math.PI / 2)
      .premultiply(axe.quaternion);
    const handleColliderDesc = ColliderDesc.capsule(1.35 * scale, 0.2 * scale)
      .setTranslation(...handlePosition.toArray())
      .setRotation(handleRotation)
      .setRestitution(0.4);
    physics.addCollider(handleColliderDesc);

    this.debug(shadow);
  }

  private debug(shadow: ShadowCaster) {
    const folder = debugPanel.landmarks.addFolder({
      title: "Leviathan Axe",
      expanded: false,
    });
    folder
      .addBinding(shadowSettings, "depthBias", {
        label: "Shadow bias (m)",
        min: 0,
        max: 0.5,
        step: 0.001,
      })
      .on("change", ({ value }) => shadow.setDepthBias(value));
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
    });
    folder.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
    });
    folder.addBinding(uniforms.uEmissionScale, "value", {
      label: "Emission scale",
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

class LeviathanAxeMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { leviathanAxeDiffuseEmissive, leviathanAxeNormal, leviathanAxeORM } =
      assets.resources;

    const diffuseEmission = texture(leviathanAxeDiffuseEmissive, uv());
    this.colorNode = diffuseEmission.rgb.mul(uniforms.uDiffuseScale);

    const emissive = color("lightblue")
      .mul(diffuseEmission.a)
      .mul(uniforms.uEmissionScale);
    this.emissiveNode = emissive;

    const normal = texture(leviathanAxeNormal, uv());
    this.normalNode = normalMap(normal, uniforms.uNormalScale);

    const orm = texture(leviathanAxeORM, uv());
    this.aoNode = orm.r.mul(uniforms.uAoScale);
    this.metalnessNode = orm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = orm.g.mul(uniforms.uRoughnessScale);
  }
}
