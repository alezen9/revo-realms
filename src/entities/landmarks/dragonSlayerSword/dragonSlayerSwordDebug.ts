import { graphics } from "../../../systems";
import { swordGraveyardFolder } from "../swordGraveyardDebug";
import { uniforms } from "./dragonSlayerSwordConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

export const debugDragonSlayerSword = (
  shadowSettings: { depthBias: number },
  materials: WireframeToggle[],
) => {
  const folder = swordGraveyardFolder.addFolder({
    title: "Dragon Slayer",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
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
};
