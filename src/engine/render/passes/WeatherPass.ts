import { stage } from "../Stage";
import type { CompositePass } from "./CompositePass";
import { renderDevice } from "../RenderDevice";

export class WeatherPass {
  constructor(private readonly compositePass: CompositePass) {}

  hasVisibleObject = () =>
    stage.weatherScene.children.some(({ visible }) => visible);

  async warmup() {
    const { renderer } = renderDevice;
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.compositePass.renderTarget);
    await renderer.compileAsync(stage.weatherScene, stage.currentCamera);
    renderer.setRenderTarget(previousRenderTarget);
  }

  render() {
    const { renderer } = renderDevice;
    const { autoClear } = renderer;
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.autoClear = false;
    renderer.setRenderTarget(this.compositePass.renderTarget);
    renderer.render(stage.weatherScene, stage.currentCamera);
    renderer.setRenderTarget(previousRenderTarget);
    renderer.autoClear = autoClear;
  }
}
