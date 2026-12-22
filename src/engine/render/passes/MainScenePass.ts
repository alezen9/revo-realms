import { DepthTexture } from "three";
import {
  NodeFrame,
  RGBFormat,
  UnsignedInt101111Type,
  type Node,
  type PassNode,
  type TextureNode,
} from "three/webgpu";
import {
  Fn,
  getViewPosition,
  min,
  mrt,
  output,
  pass,
  texture,
  uint,
  vec4,
} from "three/tsl";
import { stage } from "../Stage";
import { renderDevice } from "../RenderDevice";

export const MAIN_SCENE_PASS_SAMPLES = 4;

export class MainScenePass {
  readonly output: TextureNode;
  readonly directSun: TextureNode;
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
    this.passNode.setMRT(mrt({ output, directSun: vec4(0) }));
    this.frame.renderer = renderDevice.renderer;

    const directSunTexture = this.passNode.getTexture("directSun");
    directSunTexture.format = RGBFormat;
    directSunTexture.type = UnsignedInt101111Type;
    this.output = texture(this.passNode.getTexture("output"));
    this.directSun = texture(directSunTexture);
    this.depth = texture(depthTexture);
  }

  warmup() {
    return this.passNode.compileAsync(renderDevice.renderer);
  }

  // the nearest of the four samples of a pixel
  loadDepth = Fn<[pixel: Node<"uvec2">], Node<"float">>(([pixel]) =>
    min(
      this.depth.load(pixel).level(uint(0)).r,
      this.depth.load(pixel).level(uint(1)).r,
      this.depth.load(pixel).level(uint(2)).r,
      this.depth.load(pixel).level(uint(3)).r,
    ),
  );

  // xyz -> world position
  // w -> view distance
  getSurface = Fn<[uv: Node<"vec2">, depth: Node<"float">], Node<"vec4">>(
    ([uv, depth]) => {
      const { uCurrentCameraProjectionInverse, uCurrentCameraWorldMatrix } =
        stage;
      const view = getViewPosition(uv, depth, uCurrentCameraProjectionInverse);
      const viewPosition = view.toVar();
      const world = uCurrentCameraWorldMatrix.mul(vec4(viewPosition, 1)).xyz;
      return vec4(world, viewPosition.length());
    },
  );

  render() {
    const camera = stage.currentCamera;
    if (this.passNode.camera !== camera) {
      this.passNode.camera = camera;
      this.passNode.needsUpdate = true;
    }
    this.passNode.updateBefore(this.frame);
  }
}
