import { debugPanel } from "../../systems";
import { uniforms } from "./spruceTreesConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

export const debugSpruceTrees = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Spruce trees",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  const canopy = folder.addFolder({
    title: "Canopy",
  });
  canopy.addBinding(uniforms.uCanopyDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  canopy.addBinding(uniforms.uCanopyDrag, "value", {
    label: "Drag",
    min: 0,
    max: 0.02,
    step: 0.0005,
  });
  canopy.addBinding(uniforms.uCanopySwayAmount, "value", {
    label: "Sway amount",
    min: 0,
    max: 0.1,
    step: 0.001,
  });
  canopy.addBinding(uniforms.uCanopySwaySpeed, "value", {
    label: "Sway speed",
    min: 0,
    max: 8,
    step: 0.05,
  });

  const bark = folder.addFolder({
    title: "Bark",
  });

  bark.addBinding(uniforms.uBarkUvScale, "value", {
    label: "UV scale",
    min: 0,
  });
  bark.addBinding(uniforms.uBarkDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  bark.addBinding(uniforms.uBarkNormalScale, "value", {
    label: "Normal scale",
    min: 0,
  });
};
