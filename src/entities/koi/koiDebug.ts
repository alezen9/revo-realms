import { debugPanel } from "../../systems";
import { uniforms } from "./koiConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

export const debugKoi = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Koi",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
};
