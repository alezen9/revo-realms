import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";

import { uniforms } from "./gokuStatueConfig";

type ShadowSettings = { depthBias: number };

export const debugGokuStatue = (
  graphics: Graphics,
  debugPanel: DebugPanel,
  shadowSettings: ShadowSettings,
) => {
  const folder = debugPanel.landmarks.addFolder({
    title: "Goku Statue",
    expanded: false,
  });
  folder.addBinding(uniforms.uUvScale, "value", {
    label: "UV scale",
    min: 0,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  folder.addBinding(uniforms.uNormalScale, "value", {
    label: "Normal scale",
    min: 0,
  });
  folder
    .addBinding(shadowSettings, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.001,
    })
    .on("change", ({ value }) =>
      graphics.vsmPass.setCasterDepthBiasById("goku-statue", value),
    );
  return folder;
};
