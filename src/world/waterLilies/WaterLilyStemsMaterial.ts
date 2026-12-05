import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { DoubleSide } from "three";
import { transformNormalToView, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { uniforms } from "./waterLiliesConfig";

export class WaterLilyStemsMaterial extends RevoLambertMaterial {
  constructor(atmosphere: Atmosphere, lilyPosition: Node<"vec3">) {
    super(atmosphere);
    this.side = DoubleSide;
    this.colorNode = uniforms.uStemColor;
    this.normalNode = transformNormalToView(vec3(0, 1, 0));
    this.positionNode = lilyPosition;
  }
}
