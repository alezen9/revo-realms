import type { DebugPanel } from "../../tooling/debug/DebugPanel";

import { uniforms } from "./butterfliesConfig";

export const debugButterflies = (debugPanel: DebugPanel) => {
  const folder = debugPanel.world.addFolder({
    title: "Butterflies",
    expanded: false,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 10,
  });
  folder.addBinding(uniforms.uSize, "value", {
    label: "Size",
    min: 0.1,
    max: 1.5,
  });
  folder.addBinding(uniforms.uSpeed, "value", {
    label: "Speed",
    min: 0,
    max: 4,
  });
};
