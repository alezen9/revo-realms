import type { Mesh } from "three";
import { debugPanel, graphics } from "../../../systems";
import { uniforms } from "./gokuStatueConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

type ShadowSettings = { depthBias: number };

export const debugGokuStatue = (
  gokuStatue: Mesh,
  shadowSettings: ShadowSettings,
  materials: WireframeToggle[],
) => {
  const folder = debugPanel.landmarks.addFolder({
    title: "Goku Statue",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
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
      step: 0.005,
    })
    .on("change", ({ value }) => {
      graphics.vsmPass.setCasterDepthBias(gokuStatue, value);
    });
};
