import type { DebugPanel } from "../../tooling/debug/DebugPanel";

import { uniforms } from "./lakePlantsConfig";

export const debugLakePlants = (debugPanel: DebugPanel) => {
  const folder = debugPanel.world.addFolder({
    title: "Lake plants",
    expanded: false,
  });
  folder.addBinding(uniforms.uTint, "value", {
    label: "Tint",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uVariantTint, "value", {
    label: "Variant tint",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uBrightnessSpread, "value", {
    label: "Brightness spread",
    min: 0,
    max: 0.6,
    step: 0.01,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 6,
  });
  return folder;
};
