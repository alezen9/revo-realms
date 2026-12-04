import { texture, uv } from "three/tsl";
import { assets } from "../../systems";
import { RevoLambertMaterial } from "../../systems/rendering/materials/RevoLambertMaterial";
import { uniforms } from "./lakeRocksConfig";

export class LakeRocksMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const rockUv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(assets.resources.lakeRocksDiffuse, rockUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
  }
}
