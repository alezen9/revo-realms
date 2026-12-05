import type { DebugPanel } from "../../../tooling/debug/DebugPanel";

import { getSwordGraveyardFolder } from "../swordGraveyardDebug";
import { uniforms } from "./yoruConfig";
import { vsmCasters } from "../../../engine/render/shadows/casters/VSMCasters";

export const debugYoru = (
  debugPanel: DebugPanel,
  shadowSettings: { depthBias: number },
) => {
  const folder = getSwordGraveyardFolder(debugPanel).addFolder({
    title: "Yoru",
    expanded: false,
  });
  folder
    .addBinding(shadowSettings, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.001,
    })
    .on("change", ({ value }) =>
      vsmCasters.setCasterDepthBiasById("yoru", value),
    );
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  folder.addBinding(uniforms.uNormalScale, "value", {
    label: "Normal scale",
    min: 0,
  });
  folder.addBinding(uniforms.uAoScale, "value", {
    label: "AO scale",
    min: 0,
  });
  folder.addBinding(uniforms.uMetalnessScale, "value", {
    label: "Metalness scale",
    min: 0,
  });
  folder.addBinding(uniforms.uRoughnessScale, "value", {
    label: "Roughness scale",
    min: 0,
  });
  return folder;
};
