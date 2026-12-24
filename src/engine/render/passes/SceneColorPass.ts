import { RGBFormat, UnsignedInt101111Type } from "three";
import type { MainScenePass } from "./MainScenePass";
import type { ShadowPass } from "../shadows/ShadowPass";
import { TexturePass } from "./TexturePass";

export class SceneColorPass extends TexturePass {
  constructor(mainScenePass: MainScenePass, shadowPass: ShadowPass) {
    super("Scene color", shadowPass.apply(mainScenePass.output));
    this.renderTarget.texture.format = RGBFormat;
    this.renderTarget.texture.type = UnsignedInt101111Type;
  }
}
