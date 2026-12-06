import { RGBFormat, UnsignedInt101111Type } from "three";
import type { Node } from "three/webgpu";
import type { MainScenePass } from "./MainScenePass";
import type { ShadowPass } from "../shadows/ShadowPass";
import { TexturePass } from "./TexturePass";

export class SceneColorPass extends TexturePass {
  readonly shadowedColor: Node<"vec4">;

  constructor(mainScenePass: MainScenePass, shadowPass: ShadowPass) {
    const shadowedColor = shadowPass.apply(mainScenePass.output);
    super("Scene color", shadowedColor);
    this.shadowedColor = shadowedColor;
    this.output.value.format = RGBFormat;
    this.output.value.type = UnsignedInt101111Type;
  }
}
