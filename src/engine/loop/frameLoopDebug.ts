import { debugPanel } from "../../tooling/debug/DebugPanel";
import { rendererConfig, renderDevice } from "../render/RenderDevice";
import { frameCadence } from "./FrameCadence";

export const debugFrameLoop = () => {
  const folder = debugPanel.engine.addFolder({
    title: "Performance",
    expanded: false,
  });
  const config = {
    renderDivisor: frameCadence.divisor,
  };

  const cadences = frameCadence.getRenderCadences();
  const options: Record<string, number> = {};
  for (const cadence of cadences)
    options[cadence.fps.toFixed(2)] = cadence.divisor;

  folder
    .addBinding(config, "renderDivisor", {
      label: "Render FPS",
      options,
    })
    .on("change", ({ value }) => frameCadence.setRenderDivisor(value));

  folder
    .addBinding(rendererConfig, "resolutionScale", {
      label: "Resolution scale",
      min: 0.4,
      max: 1,
      step: 0.05,
    })
    .on("change", () => renderDevice.applyResolution());
};
