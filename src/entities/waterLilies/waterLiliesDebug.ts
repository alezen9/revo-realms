import { debugPanel } from "../../systems";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";
import { uniforms } from "./waterLiliesConfig";

export const debugWaterLilies = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Water lilies",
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
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 10,
  });
  folder.addBinding(uniforms.uRoughnessScale, "value", {
    label: "Roughness scale",
    min: 0,
    max: 2,
    step: 0.01,
  });
  folder.addBinding(uniforms.uNormalScale, "value", {
    label: "Normal scale",
    min: 0,
    max: 4,
    step: 0.01,
  });
  folder.addBinding(uniforms.uStemColor, "value", {
    label: "Stem color",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uBob, "value", {
    label: "Bob",
    min: 0,
    max: 0.1,
    step: 0.001,
  });
  folder.addBinding(uniforms.uSwell, "value", {
    label: "Swell",
    min: 0,
    max: 0.1,
    step: 0.001,
  });
  folder.addBinding(uniforms.uRippleLift, "value", {
    label: "Ripple lift",
    min: 0,
    max: 10,
    step: 0.1,
  });
  folder.addBinding(uniforms.uDipDepth, "value", {
    label: "Dip depth",
    min: 0,
    max: 1,
    step: 0.01,
  });
  folder.addBinding(uniforms.uPushStrength, "value", {
    label: "Push strength",
    min: 0,
    max: 3,
    step: 0.01,
  });
  folder.addBinding(uniforms.uAnchorStiffness, "value", {
    label: "Anchor stiffness",
    min: 0,
    max: 1,
    step: 0.01,
  });
  folder.addBinding(uniforms.uDrag, "value", {
    label: "Drag",
    min: 0.05,
    max: 5,
    step: 0.01,
  });
};
