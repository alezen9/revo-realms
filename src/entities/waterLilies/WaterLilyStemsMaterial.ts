import { DoubleSide } from "three";
import { positionLocal, transformNormalToView, vec3 } from "three/tsl";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { uniforms } from "./waterLiliesConfig";
import { getLilyPosition } from "./WaterLilyPadsMaterial";

export class WaterLilyStemsMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.side = DoubleSide;
    this.colorNode = uniforms.uStemColor;
    this.normalNode = transformNormalToView(vec3(0, 1, 0));
    this.positionNode = getLilyPosition(positionLocal);
  }
}
