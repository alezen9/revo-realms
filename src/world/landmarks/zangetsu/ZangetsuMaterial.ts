import type { Atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { normalMap, texture, uv } from "three/tsl";
import type { Texture } from "three";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { uniforms } from "./zangetsuConfig";

export class ZangetsuMaterial extends RevoStandardMaterial {
  constructor(
    atmosphere: Atmosphere,
    zangetsuDiffuse: Texture,
    zangetsuNormal: Texture,
    zangetsuARM: Texture,
  ) {
    super(atmosphere);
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
