import { normalMap, texture, uv } from "three/tsl";
import { assets } from "../../../systems";
import { RevoStandardMaterial } from "../../../systems/rendering/materials/RevoStandardMaterial";
import { uniforms } from "./gokuStatueConfig";

export class GokuStatueMaterial extends RevoStandardMaterial {
  constructor() {
    super();

    const _uv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(assets.resources.concreteDiffuse, _uv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(assets.resources.concreteNormal, _uv);
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);
  }
}
