import { debugPanel } from "../../../systems";
import { config, flakeConfig, uniforms } from "./snowConfig";

export const debugSnow = () => {
  const folder = debugPanel.environment.addFolder({
    title: "Snow",
    expanded: false,
  });
  folder.addBinding(flakeConfig, "countAtHeavySnow", {
    label: "Flakes in heavy snow",
    min: 1024,
    max: config.POOL_SIZE,
    step: 1024,
  });
  folder.addBinding(uniforms.uWindDrift, "value", {
    label: "Wind drift",
    min: 0,
    max: 1,
    step: 0.01,
  });
  folder.addBinding(uniforms.uFlakeScale, "value", {
    label: "Flake scale",
    min: 1,
    max: 6,
    step: 0.1,
  });
  folder.addBinding(uniforms.uOpacity, "value", {
    label: "Opacity",
    min: 0,
    max: 1,
    step: 0.01,
  });
};
