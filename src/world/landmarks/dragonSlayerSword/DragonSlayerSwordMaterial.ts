import type { Atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { normalMap, texture, uv } from "three/tsl";
import type { Texture } from "three";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { uniforms } from "./dragonSlayerSwordConfig";

export class DragonSlayerSwordMaterial extends RevoStandardMaterial {
  constructor(
    atmosphere: Atmosphere,
    dragonSlayerSwordDiffuse: Texture,
    dragonSlayerSwordNormal: Texture,
    dragonSlayerSwordARM: Texture,
  ) {
    super(atmosphere);
    const diffuse = texture(dragonSlayerSwordDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
    const normal = texture(dragonSlayerSwordNormal, uv());
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);

    const orm = texture(dragonSlayerSwordARM, uv());
    this.aoNode = orm.r.mul(uniforms.uAoScale);
    this.metalnessNode = orm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = orm.g.mul(uniforms.uRoughnessScale);
  }
}
