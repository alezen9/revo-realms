import type { DebugPanel } from "../../tooling/debug/DebugPanel";

import { uniforms } from "./koiConfig";

export const debugKoi = (debugPanel: DebugPanel) => {
  const folder = debugPanel.world.addFolder({
    title: "Koi",
    expanded: false,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  return folder;
};
