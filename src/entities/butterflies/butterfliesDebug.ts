import { debugPanel } from "../../systems";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";
import { uniforms } from "./butterfliesConfig";

export const debugButterflies = (material: WireframeToggle) => {
  const folder = debugPanel.world.addFolder({
    title: "Butterflies",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => material.toggleWireframe());
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 10,
  });
  folder.addBinding(uniforms.uSize, "value", {
    label: "Size",
    min: 0.1,
    max: 1.5,
  });
  folder.addBinding(uniforms.uSpeed, "value", {
    label: "Speed",
    min: 0,
    max: 4,
  });
};
