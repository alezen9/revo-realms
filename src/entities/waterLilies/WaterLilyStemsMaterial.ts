import { DoubleSide } from "three";
import { transformNormalToView, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { RevoLambertMaterial } from "../../systems/rendering/materials/RevoLambertMaterial";
import { uniforms } from "./waterLiliesConfig";

export class WaterLilyStemsMaterial extends RevoLambertMaterial {
  constructor(lilyPosition: Node<"vec3">) {
    super();
    this.side = DoubleSide;
    this.colorNode = uniforms.uStemColor;
    this.normalNode = transformNormalToView(vec3(0, 1, 0));
    this.positionNode = lilyPosition;
  }
}
