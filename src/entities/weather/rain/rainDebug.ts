import { debugPanel } from "../../../systems";
import { rainSettings, uniforms } from "./rainConfig";

export const debugRain = () => {
  const folder = debugPanel.environment.addFolder({
    title: "Rain",
    expanded: false,
  });
  folder.addBinding(rainSettings, "bendRatio", {
    label: "Bend",
    min: 0,
    max: 1.5,
    step: 0.01,
  });
  folder.addBinding(uniforms.uRainDistance, "value", {
    label: "Rain distance",
    min: 16,
    max: 150,
    step: 1,
  });
  folder.addBinding(uniforms.uStreakLength, "value", {
    label: "Streak length",
    min: 0.05,
    max: 1.5,
    step: 0.01,
  });
  folder.addBinding(uniforms.uSplashSize, "value", {
    label: "Splash size",
    min: 0.02,
    max: 0.5,
    step: 0.01,
  });
  folder.addBinding(uniforms.uSplashOpacity, "value", {
    label: "Splash opacity",
    min: 0,
    max: 1,
    step: 0.01,
  });
  folder.addBinding(uniforms.uOpacity, "value", {
    label: "Opacity",
    min: 0,
    max: 1,
    step: 0.01,
  });
};
