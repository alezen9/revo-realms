import { ColliderDesc } from "@dimforge/rapier3d";
import { normalMap, texture, uniform, uv } from "three/tsl";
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
  uDiffuseScale: uniform(1.15),
  uNormalScale: uniform(1.5),
  uUvScale: uniform(4.75),
};

const shadowSettings = { depthBias: 0.275 };

export class GokuStatue {
  constructor() {
    const { gokuStatueModel } = assets.resources;
    const statue = assets.getMesh("goku-statue", gokuStatueModel).clone(false);
    const collider = assets
      .getMesh("goku-statue-collider", gokuStatueModel)
      .clone(false);
    placeAtAnchor("goku-statue", [statue, collider]);
    statue.material = new GokuStatueMaterial();
    stage.mainScene.add(statue);
    const shadow = shadowCasters.add(statue, shadowSettings);

    // physics
    const colliderDesc = ColliderDesc.cuboid(
      0.5 * collider.scale.x,
      0.5 * collider.scale.y,
      0.5 * collider.scale.z,
    )
      .setTranslation(...collider.position.toArray())
      .setRotation(collider.quaternion)
      .setRestitution(0.4);
    physics.addCollider(colliderDesc);

    this.debug(shadow);
  }

  private debug(shadow: ShadowCaster) {
    const folder = debugPanel.landmarks.addFolder({
      title: "Goku Statue",
      expanded: false,
    });
    folder.addBinding(uniforms.uUvScale, "value", {
      label: "UV scale",
      min: 0,
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
    });
    folder.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
    });
    folder
      .addBinding(shadowSettings, "depthBias", {
        label: "Shadow bias (m)",
        min: 0,
        max: 0.5,
        step: 0.001,
      })
      .on("change", ({ value }) => shadow.setDepthBias(value));
  }
}

class GokuStatueMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { concreteDiffuse, concreteNormal } = assets.resources;

    const scaledUv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(concreteDiffuse, scaledUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(concreteNormal, scaledUv);
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);
  }
}
