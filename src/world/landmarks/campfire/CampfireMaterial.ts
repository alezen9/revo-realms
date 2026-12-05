import type { Atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { normalMap, texture, uv } from "three/tsl";
import type { Texture } from "three";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";

export class CampfireMaterial extends RevoStandardMaterial {
  constructor(
    atmosphere: Atmosphere,
    campfireDiffuse: Texture,
    campfireNormalRoughness: Texture,
  ) {
    super(atmosphere);
    const diffuse = texture(campfireDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(2);
    const normalRoughness = texture(campfireNormalRoughness, uv());
    this.normalNode = normalMap(normalRoughness.rgb);
    this.roughnessNode = normalRoughness.a;
  }
}
