import { debugPanel } from "../../../systems";
import { srgbColorTarget } from "../../../systems/debug/tweakpaneColor";
import { uniforms } from "./flowersConfig";
import { petalUniforms } from "./flowersPetalsConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

export const debugFlowers = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Flowers",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  const color = folder.addFolder({ title: "Color", expanded: false });
  const wind = folder.addFolder({ title: "Wind", expanded: false });
  const scale = folder.addFolder({ title: "Scale", expanded: false });

  color.addBinding(srgbColorTarget(uniforms.uColor1.value), "value", {
    label: "Color 1",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uColor2.value), "value", {
    label: "Color 2",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uColor3.value), "value", {
    label: "Color 3",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uColor4.value), "value", {
    label: "Color 4",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 3,
    step: 0.01,
  });
  wind.addBinding(uniforms.uWindSwayAmount, "value", {
    label: "Sway amount",
    min: 0,
    max: 0.2,
    step: 0.005,
  });
  wind.addBinding(uniforms.uWindDrag, "value", {
    label: "Drag",
    min: 0,
    max: 0.03,
    step: 0.0005,
  });
  wind.addBinding(uniforms.uWindSwaySpeed, "value", {
    label: "Sway speed",
    min: 0,
    max: 3,
    step: 0.01,
  });
  wind.addBinding(uniforms.uWindVerticalBobStrength, "value", {
    label: "Vertical bob strength",
    min: 0,
    max: 0.2,
    step: 0.005,
  });
  scale.addBinding(uniforms.uMinScale, "value", {
    label: "Min scale",
    min: 0,
    max: 3,
    step: 0.001,
  });
  scale.addBinding(uniforms.uMaxScale, "value", {
    label: "Max scale",
    min: 0,
    max: 3,
    step: 0.001,
  });

  const petals = folder.addFolder({
    title: "Petals",
    expanded: false,
  });
  petals.addBinding(petalUniforms.uPetalsPerFlower, "value", {
    label: "Petals per flower",
    min: 0,
    max: 5,
  });
  petals.addBinding(petalUniforms.uWindShedRate, "value", {
    label: "Wind shed rate",
    min: 0,
    max: 0.05,
    step: 0.0005,
  });
  petals.addBinding(petalUniforms.uShedWindSpeed, "value", {
    label: "Shed wind speed",
    min: 0,
    max: 15,
    step: 0.1,
  });
  petals.addBinding(petalUniforms.uWindCatch, "value", {
    label: "Wind catch",
    min: 0,
    max: 1.5,
    step: 0.01,
  });
  petals.addBinding(petalUniforms.uSize, "value", {
    label: "Size",
    min: 0.05,
    max: 1,
    step: 0.01,
  });
  petals.addBinding(petalUniforms.uGlint, "value", {
    label: "Glint",
    min: 0,
    max: 5,
  });
};
