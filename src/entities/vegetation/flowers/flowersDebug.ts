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
  color.addBinding(uniforms.uBrightness, "value", {
    label: "Brightness",
    min: 0,
    max: 3,
    step: 0.01,
  });
  wind.addBinding(uniforms.uWindAmbientStrength, "value", {
    label: "Ambient strength",
    min: 0,
    max: 0.5,
    step: 0.01,
  });
  wind.addBinding(uniforms.uWindDirectionalStrength, "value", {
    label: "Directional strength",
    min: 0,
    max: 1,
    step: 0.01,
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
  petals.addBinding(petalUniforms.uGustShedRate, "value", {
    label: "Gust shed rate",
    min: 0,
    max: 0.5,
    step: 0.005,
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
