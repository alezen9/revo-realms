import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";

import { getSwordGraveyardFolder } from "../swordGraveyardDebug";
import { uniforms } from "./dragonSlayerSwordConfig";

export const debugDragonSlayerSword = (
  graphics: Graphics,
  debugPanel: DebugPanel,
  shadowSettings: { depthBias: number },
) => {
  const folder = getSwordGraveyardFolder(debugPanel).addFolder({
    title: "Dragon Slayer",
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
      graphics.vsmPass.setCasterDepthBiasById("dragon-slayer", value),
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
