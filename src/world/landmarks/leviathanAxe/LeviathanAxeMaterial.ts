import { color, normalMap, texture, uv } from "three/tsl";
import type { Texture } from "three";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { uniforms } from "./leviathanAxeConfig";

export class LeviathanAxeMaterial extends RevoStandardMaterial {
  constructor(
    leviathanAxeDiffuseEmissive: Texture,
    leviathanAxeNormal: Texture,
    leviathanAxeORM: Texture,
  ) {
    super();

    const diffuseEmission = texture(leviathanAxeDiffuseEmissive, uv());
    this.colorNode = diffuseEmission.rgb.mul(uniforms.uDiffuseScale);

    const emissive = color("lightblue")
      .mul(diffuseEmission.a)
      .mul(uniforms.uEmissionScale);
    this.emissiveNode = emissive;

    const normal = texture(leviathanAxeNormal, uv());
    this.normalNode = normalMap(normal, uniforms.uNormalScale);

    const orm = texture(leviathanAxeORM, uv());
    this.aoNode = orm.r.mul(uniforms.uAoScale);
    this.metalnessNode = orm.b.mul(uniforms.uMetalnessScale);
    this.roughnessNode = orm.g.mul(uniforms.uRoughnessScale);
  }
}
