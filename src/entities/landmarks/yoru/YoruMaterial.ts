import { normalMap, texture, uv } from "three/tsl";
import { assets } from "../../../systems";
import { RevoStandardMaterial } from "../../../systems/rendering/materials/RevoStandardMaterial";
import { uniforms } from "./yoruConfig";

export class YoruMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const diffuse = texture(assets.resources.yoruDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
    const normal = texture(assets.resources.yoruNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    const arm = texture(assets.resources.yoruARM, uv());
    this.aoNode = arm.r.mul(uniforms.uAoScale);
    this.metalnessNode = arm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = arm.g.mul(uniforms.uRoughnessScale);
  }
}
