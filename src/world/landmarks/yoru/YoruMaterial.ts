import type { Atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { normalMap, texture, uv } from "three/tsl";
import type { Texture } from "three";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { uniforms } from "./yoruConfig";

export class YoruMaterial extends RevoStandardMaterial {
  constructor(
    atmosphere: Atmosphere,
    yoruDiffuse: Texture,
    yoruNormal: Texture,
    yoruARM: Texture,
  ) {
    super(atmosphere);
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
