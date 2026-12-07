import { uniforms } from "./gokuStatueConfig";
import type { ShadowCaster } from "../../../engine/render/shadows/casters/ShadowCasters";
import { debugPanel } from "../../../engine/debug/DebugPanel";

type ShadowSettings = { depthBias: number };

export const debugGokuStatue = (
  shadowSettings: ShadowSettings,
  shadow: ShadowCaster,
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
    .on("change", ({ value }) => shadow.setDepthBias(value));
  return folder;
};
