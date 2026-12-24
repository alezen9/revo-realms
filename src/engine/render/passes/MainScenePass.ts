import { DepthTexture, HalfFloatType } from "three";
import {
  RenderTarget,
  RGBFormat,
  UnsignedInt101111Type,
  type Node,
} from "three/webgpu";
import {
  Fn,
  getViewPosition,
  min,
  mrt,
  output,
  texture,
  uint,
  vec4,
} from "three/tsl";
import { stage } from "../Stage";
import { renderDevice } from "../RenderDevice";

const sceneOutputs = mrt({ output, directSun: vec4(0) });

export class MainScenePass {
  private readonly depthTexture = new DepthTexture(1, 1);
  private readonly renderTarget = new RenderTarget(1, 1, {
    type: HalfFloatType,
    count: 2,
    samples: 4,
    depthTexture: this.depthTexture,
    storeMultisampledColorBuffer: false,
  });
  readonly output = texture(this.renderTarget.textures[0]);
  readonly directSun = texture(this.renderTarget.textures[1]);
  readonly depth = texture(this.depthTexture);

  constructor() {
    const [output, directSun] = this.renderTarget.textures;
    output.name = "output";
    directSun.name = "directSun";
    directSun.format = RGBFormat;
    directSun.type = UnsignedInt101111Type;
  }

  async compile() {
    renderDevice.renderer.setRenderTarget(this.renderTarget);
    renderDevice.renderer.setMRT(sceneOutputs);
    await renderDevice.renderer.compileAsync(
      stage.mainScene,
      stage.currentCamera,
    );
    renderDevice.renderer.setMRT(null);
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
    this.renderTarget.setSize(
      renderDevice.sizeInPixels.x,
      renderDevice.sizeInPixels.y,
    );
    renderDevice.renderer.setRenderTarget(this.renderTarget);
    renderDevice.renderer.setMRT(sceneOutputs);
    renderDevice.renderer.render(stage.mainScene, stage.currentCamera);
    renderDevice.renderer.setMRT(null);
  }
}
