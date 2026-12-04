import { normalMap, texture, uv } from "three/tsl";
import { assets } from "../../../systems";
import { RevoStandardMaterial } from "../../../systems/rendering/materials/RevoStandardMaterial";
import { uniforms } from "./zangetsuConfig";

export class ZangetsuMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const diffuse = texture(assets.resources.zangetsuDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
    const normal = texture(assets.resources.zangetsuNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    const arm = texture(assets.resources.zangetsuARM, uv());
    this.aoNode = arm.r.mul(uniforms.uAoScale);
    this.metalnessNode = arm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = arm.g.mul(uniforms.uRoughnessScale);
  }
}
