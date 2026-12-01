import { normalMap, texture, uv } from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../systems";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { uniforms } from "./spruceTreesConfig";

export class SpruceTreesCanopyMaterial extends VSMReceiverLambertMaterial {
  constructor(position: Node<"vec3">) {
    super();
    this.forceSinglePass = true;

    const diffuse = texture(assets.resources.spruceCanopyDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uCanopyDiffuseScale);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;

    this.positionNode = position;
  }
}

export class SpruceTreesBarkMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;
    const barkUv = uv().mul(uniforms.uBarkUvScale);
    const diffuse = texture(assets.resources.spruceBarkDiffuse, barkUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uBarkDiffuseScale);

    const normal = texture(assets.resources.spruceBarkNormal, barkUv);
    this.normalNode = normalMap(normal, uniforms.uBarkNormalScale);
  }
}
