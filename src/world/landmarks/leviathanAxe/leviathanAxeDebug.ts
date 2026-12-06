import type { DebugPanel } from "../../../engine/debug/DebugPanel";

import { uniforms } from "./leviathanAxeConfig";
import type { ShadowCaster } from "../../../engine/render/shadows/casters/ShadowCasters";

export const debugLeviathanAxe = (
  debugPanel: DebugPanel,
  shadowSettings: { depthBias: number },
  shadow: ShadowCaster,
) => {
  const folder = debugPanel.landmarks.addFolder({
    title: "Leviathan Axe",
    expanded: false,
  });
  folder
    .addBinding(shadowSettings, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.001,
    })
    .on("change", ({ value }) => shadow.setDepthBias(value));
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  folder.addBinding(uniforms.uNormalScale, "value", {
    label: "Normal scale",
    min: 0,
  });
  folder.addBinding(uniforms.uEmissionScale, "value", {
    label: "Emission scale",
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
