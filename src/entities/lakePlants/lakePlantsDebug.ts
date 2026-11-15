import { debugPanel } from "../../systems";
import { uniforms } from "./lakePlantsConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

export const debugLakePlants = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Lake plants",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  folder.addBinding(uniforms.uTint, "value", {
    label: "Tint",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uVariantTint, "value", {
    label: "Variant tint",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uBrightnessSpread, "value", {
    label: "Brightness spread",
    min: 0,
    max: 0.6,
    step: 0.01,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 6,
  });
};
