import { DepthTexture } from "three";
import {
  NodeFrame,
  RedFormat,
  RGBFormat,
  UnsignedByteType,
  UnsignedInt101111Type,
  type PassNode,
  type TextureNode,
} from "three/webgpu";
import { mrt, output, pass, texture, vec4 } from "three/tsl";
import { stage } from "../Stage";
import { renderDevice } from "../RenderDevice";

export const MAIN_SCENE_PASS_SAMPLES = 4;

export class MainScenePass {
  readonly output: TextureNode;
  readonly directSun: TextureNode;
  readonly softShadow: TextureNode;
  readonly depth: TextureNode;
  private readonly passNode: PassNode;
  private readonly frame = new NodeFrame();

  constructor() {
    const depthTexture = new DepthTexture();
    this.passNode = pass(stage.mainScene, stage.currentCamera, {
      samples: MAIN_SCENE_PASS_SAMPLES,
      storeMultisampledColorBuffer: false,
      depthTexture,
    });
    this.passNode.name = "Main scene";
    this.passNode.setMRT(
      mrt({ output, directSun: vec4(0), softShadow: vec4(0) }),
    );
    this.frame.renderer = renderDevice.renderer;

    const directSunTexture = this.passNode.getTexture("directSun");
    directSunTexture.format = RGBFormat;
    directSunTexture.type = UnsignedInt101111Type;
    const softShadowTexture = this.passNode.getTexture("softShadow");
    softShadowTexture.format = RedFormat;
    softShadowTexture.type = UnsignedByteType;
    this.output = texture(this.passNode.getTexture("output"));
    this.directSun = texture(directSunTexture);
    this.softShadow = texture(softShadowTexture);
    this.depth = texture(depthTexture);
  }

  warmup() {
    return this.passNode.compileAsync(renderDevice.renderer);
  }

  render() {
    const camera = stage.currentCamera;
    if (this.passNode.camera !== camera) {
      this.passNode.camera = camera;
      this.passNode.needsUpdate = true;
    }
    this.passNode.updateBefore(this.frame);
  }
}
