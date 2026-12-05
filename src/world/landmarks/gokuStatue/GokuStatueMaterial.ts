import type { Atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { normalMap, texture, uv } from "three/tsl";
import type { Texture } from "three";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { uniforms } from "./gokuStatueConfig";

export class GokuStatueMaterial extends RevoStandardMaterial {
  constructor(
    atmosphere: Atmosphere,
    concreteDiffuse: Texture,
    concreteNormal: Texture,
  ) {
    super(atmosphere);

    const _uv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(concreteDiffuse, _uv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const normal = texture(concreteNormal, _uv);
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);
  }
}
