import type { Scene } from "three";
import type { RenderTarget } from "three/webgpu";
import { graphics } from "../Graphics";
import { stage } from "../scene/Stage";

export class RainPass {
  constructor(
    private readonly scene: Scene,
    private readonly renderTarget: RenderTarget,
  ) {}

  render() {
    const { renderer } = graphics;
    const { autoClear } = renderer;
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderTarget);
    renderer.render(this.scene, stage.renderCamera);
    renderer.setRenderTarget(previousRenderTarget);
    renderer.autoClear = autoClear;
  }
}
