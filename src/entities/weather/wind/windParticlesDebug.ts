import { debugPanel } from "../../../systems";
import { uniforms } from "./windParticlesConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

export const debugWindParticles = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Wind particles",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });

  folder.addBinding(uniforms.uColor, "value", {
    label: "Color",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uSpeed, "value", {
    label: "Speed",
    min: 0,
    max: 3,
    step: 0.01,
  });
  folder.addBinding(uniforms.uTurbulence, "value", {
    label: "Turbulence",
    min: 0,
    max: 3,
    step: 0.01,
  });
  folder.addBinding(uniforms.uHeight, "value", {
    label: "Height",
    min: 0.5,
    max: 12,
    step: 0.1,
  });
  folder.addBinding(uniforms.uSize, "value", {
    label: "Size",
    min: 0.25,
    max: 4,
    step: 0.01,
  });
};
