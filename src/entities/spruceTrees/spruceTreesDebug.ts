import { debugPanel, graphics } from "../../systems";
import { canopySway, uniforms } from "./spruceTreesConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

export const debugSpruceTrees = (
  materials: WireframeToggle[],
  barkShadow: { depthBias: number },
  canopyShadow: { depthBias: number },
) => {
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
  canopy
    .addBinding(canopyShadow, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.001,
    })
    .on("change", ({ value }) =>
      graphics.vsmPass.setCasterDepthBiasById("spruce-canopy", value),
    );
  canopy.addBinding(uniforms.uCanopyDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  canopy.addBinding(canopySway, "speed", {
    label: "Sway speed",
    min: 0,
  });
  canopy.addBinding(canopySway, "windSpeedup", {
    label: "Sway speedup in wind",
    min: 0,
  });
  canopy.addBinding(uniforms.uCanopyAmbientAmount, "value", {
    label: "Ambient sway",
    min: 0,
  });
  canopy.addBinding(uniforms.uCanopyGustAmount, "value", {
    label: "Wind push",
    min: 0,
  });

  const bark = folder.addFolder({
    title: "Bark",
  });

  bark
    .addBinding(barkShadow, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.001,
    })
    .on("change", ({ value }) =>
      graphics.vsmPass.setCasterDepthBiasById("spruce-bark", value),
    );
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
