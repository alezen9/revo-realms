import type { Texture } from "three";
import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { texture, uv } from "three/tsl";

import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { uniforms } from "./lakeRocksConfig";

export class LakeRocksMaterial extends RevoLambertMaterial {
  constructor(atmosphere: Atmosphere, lakeRocksDiffuse: Texture) {
    super(atmosphere);
    const rockUv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(lakeRocksDiffuse, rockUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
  }
}
