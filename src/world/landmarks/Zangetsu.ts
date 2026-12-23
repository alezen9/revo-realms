import { normalMap, texture, uniform, uv } from "three/tsl";
import { placeAtAnchor } from "./placeAtAnchor";
import { createSwordCollider } from "./createSwordCollider";
import { getSwordGraveyardFolder } from "./swordGraveyardDebug";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";

const BLADE = { width: 1.4, thickness: 0.4, height: 6.5 };

const uniforms = {
  uDiffuseScale: uniform(3),
  uNormalScale: uniform(2),
  uAoScale: uniform(1),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1),
};

export class Zangetsu {
  constructor() {
    const { zangetsuModel } = assets.resources;
    const sword = assets.getMesh("zangetsu", zangetsuModel).clone(false);
    placeAtAnchor("zangetsu", [sword]);
    sword.material = new ZangetsuMaterial();
    stage.mainScene.add(sword);
    shadowCasters.add(sword);
    surfaceHeight.add(sword);
    createSwordCollider(sword, BLADE);
    this.debug();
  }

  private debug() {
    const folder = getSwordGraveyardFolder().addFolder({
      title: "Zangetsu",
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

class ZangetsuMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { zangetsuDiffuse, zangetsuNormal, zangetsuARM } = assets.resources;

    const diffuse = texture(zangetsuDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(zangetsuNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    const arm = texture(zangetsuARM, uv());
    this.aoNode = arm.r.mul(uniforms.uAoScale);
    this.metalnessNode = arm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = arm.g.mul(uniforms.uRoughnessScale);
  }
}
