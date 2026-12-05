import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { DoubleSide, type Texture } from "three";
import { normalMap, texture, uv } from "three/tsl";

import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { uniforms } from "./frogsConfig";

export class FrogMaterial extends RevoStandardMaterial {
  constructor(
    atmosphere: Atmosphere,
    frogDiffuse: Texture,
    frogNormal: Texture,
  ) {
    super(atmosphere);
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
