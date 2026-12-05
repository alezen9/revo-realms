import { graphics } from "../Graphics";
import { stage } from "../scene/Stage";
import type { CompositePass } from "./CompositePass";

export class RainPass {
  constructor(private readonly compositePass: CompositePass) {}

  async warmup() {
    const { renderer } = graphics;
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.compositePass.renderTarget);
    await renderer.compileAsync(stage.rainScene, stage.renderCamera);
    renderer.setRenderTarget(previousRenderTarget);
  }

  render() {
    const { renderer } = graphics;
    const { autoClear } = renderer;
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.autoClear = false;
    renderer.setRenderTarget(this.compositePass.renderTarget);
    renderer.render(stage.rainScene, stage.renderCamera);
    renderer.setRenderTarget(previousRenderTarget);
    renderer.autoClear = autoClear;
  }

  dispose() {}
}
