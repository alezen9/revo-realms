import type { Graphics } from "../../rendering/Graphics";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";

import { uniforms } from "./lakeRocksConfig";

type ShadowSettings = { depthBias: number };

export const debugLakeRocks = (
  graphics: Graphics,
  debugPanel: DebugPanel,
  casterIds: string[],
  shadowSettings: ShadowSettings,
) => {
  const folder = debugPanel.world.addFolder({
    title: "Lake rocks",
    expanded: false,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 4,
  });
  folder.addBinding(uniforms.uUvScale, "value", {
    label: "UV scale",
    min: 0.1,
    max: 8,
    step: 0.05,
  });
  folder
    .addBinding(shadowSettings, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.001,
    })
    .on("change", ({ value }) => {
      for (const id of casterIds)
        graphics.vsmPass.setCasterDepthBiasById(id, value);
    });
  return folder;
};
