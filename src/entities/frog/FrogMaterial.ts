import { DoubleSide } from "three";
import { normalMap, texture, uv } from "three/tsl";
import { assets } from "../../systems";
import { RevoStandardMaterial } from "../../systems/rendering/materials/RevoStandardMaterial";
import { uniforms } from "./frogsConfig";

export class FrogMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { frogDiffuse, frogNormal } = assets.resources;
    const frogUv = uv();
    const diffuse = texture(frogDiffuse, frogUv).rgb;
    const normal = texture(frogNormal, frogUv);
    this.colorNode = diffuse.mul(uniforms.uTint).mul(uniforms.uDiffuseScale);
    this.normalNode = normalMap(normal, uniforms.uNormalScale);
    this.roughness = 0.65;
    this.metalness = 0;
    this.side = DoubleSide;
  }
}
