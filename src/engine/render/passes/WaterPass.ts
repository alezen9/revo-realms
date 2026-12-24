import { HalfFloatType } from "three";
import { RenderTarget } from "three/webgpu";
import { texture } from "three/tsl";
import { stage } from "../Stage";
import { renderDevice } from "../RenderDevice";

export class WaterPass {
  private readonly renderTarget = new RenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  // rgb -> color of the lake
  // a -> its distance from the camera, 0 where there is no lake
  readonly output = texture(this.renderTarget.texture);

  constructor() {
    this.renderTarget.texture.name = "Water";
  }

  compile() {
    renderDevice.renderer.setRenderTarget(this.renderTarget);
    return renderDevice.renderer.compileAsync(
      stage.waterScene,
      stage.currentCamera,
    );
  }

  render() {
    this.renderTarget.setSize(
      renderDevice.sizeInPixels.x,
      renderDevice.sizeInPixels.y,
    );
    renderDevice.renderer.setRenderTarget(this.renderTarget);
    renderDevice.renderer.render(stage.waterScene, stage.currentCamera);
  }
}
