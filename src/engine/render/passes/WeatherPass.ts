import { stage } from "../Stage";
import type { CompositePass } from "./CompositePass";
import { renderDevice } from "../RenderDevice";
import { surfaceHeight } from "../SurfaceHeight";

export class WeatherPass {
  constructor(private readonly compositePass: CompositePass) {}

  compile() {
    renderDevice.renderer.setRenderTarget(this.compositePass.renderTarget);
    return renderDevice.renderer.compileAsync(
      stage.weatherScene,
      stage.currentCamera,
    );
  }

  render() {
    const hasWeather = stage.weatherScene.children.some(isVisible);
    if (!hasWeather) return;

    surfaceHeight.render();
    renderDevice.renderer.setRenderTarget(this.compositePass.renderTarget);
    renderDevice.renderer.autoClear = false;
    renderDevice.renderer.render(stage.weatherScene, stage.currentCamera);
    renderDevice.renderer.autoClear = true;
  }
}

const isVisible = ({ visible }: { visible: boolean }) => visible;
