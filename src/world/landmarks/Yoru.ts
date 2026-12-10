import { normalMap, texture, uniform, uv } from "three/tsl";
import { placeAtAnchor } from "./placeAtAnchor";
import { createSwordCollider } from "./createSwordCollider";
import { getSwordGraveyardFolder } from "./swordGraveyardDebug";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import {
  shadowCasters,
  type ShadowCaster,
} from "../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";

const BLADE = { width: 0.9, thickness: 0.4, height: 7.5 };
const GUARD = { width: 4.02, thickness: 0.2, height: 0.52, base: 5.27 };

const uniforms = {
  uDiffuseScale: uniform(3.4),
  uNormalScale: uniform(2.3),
  uAoScale: uniform(1),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1.35),
};

const shadowSettings = { depthBias: 0 };

export class Yoru {
  constructor() {
    const { yoruModel } = assets.resources;
    const sword = assets.getMesh("yoru", yoruModel).clone(false);
    placeAtAnchor("yoru", [sword]);
    sword.material = new YoruMaterial();
    stage.mainScene.add(sword);
    const shadow = shadowCasters.add(sword, shadowSettings);
    createSwordCollider(sword, BLADE);
    createSwordCollider(sword, GUARD);
    this.debug(shadow);
  }

  private debug(shadow: ShadowCaster) {
    const folder = getSwordGraveyardFolder().addFolder({
      title: "Yoru",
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

class YoruMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { yoruDiffuse, yoruNormal, yoruARM } = assets.resources;

    const diffuse = texture(yoruDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(yoruNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    const arm = texture(yoruARM, uv());
    this.aoNode = arm.r.mul(uniforms.uAoScale);
    this.metalnessNode = arm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = arm.g.mul(uniforms.uRoughnessScale);
  }
}
