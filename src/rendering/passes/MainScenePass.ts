import type { DepthTexture } from "three";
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
import { stage } from "../scene/Stage";
import { renderDevice } from "../RenderDevice";

export const MAIN_SCENE_PASS_SAMPLES = 4;

export class MainScenePass {
  readonly output: TextureNode;
  readonly directSun: TextureNode;
  readonly softShadow: TextureNode;
  readonly depth: TextureNode;
  readonly depthTexture: DepthTexture;
  private readonly passNode: PassNode;
  private readonly frame = new NodeFrame();

  constructor() {
    this.passNode = pass(stage.mainScene, stage.renderCamera, {
      samples: MAIN_SCENE_PASS_SAMPLES,
      storeMultisampledColorBuffer: false,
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
    const depthTexture = this.passNode.renderTarget.depthTexture;
    if (!depthTexture) throw new Error("Shadows require scene depth");
    depthTexture.renderTarget = this.passNode.renderTarget;

    this.output = texture(this.passNode.getTexture("output"));
    this.directSun = texture(directSunTexture);
    this.softShadow = texture(softShadowTexture);
    this.depth = texture(depthTexture);
    this.depthTexture = depthTexture;
  }

  warmup() {
    return this.passNode.compileAsync(renderDevice.renderer);
  }

  render() {
    const camera = stage.renderCamera;
    if (this.passNode.camera !== camera) {
      this.passNode.camera = camera;
      this.passNode.needsUpdate = true;
    }
    this.passNode.updateBefore(this.frame);
  }

  dispose() {
    this.passNode.dispose();
  }
}
