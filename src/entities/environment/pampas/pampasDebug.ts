import { debugPanel } from "../../../systems";
import { srgbColorTarget } from "../../../systems/debug/tweakpaneColor";
import { uniforms } from "./pampasConfig";
import { birdUniforms } from "./pampasBirdsConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

export const debugPampas = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Pampas",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  const plumes = folder.addFolder({ title: "Plumes", expanded: false });
  plumes.addBinding(uniforms.uDensity, "value", {
    label: "Density",
    min: 0,
    max: 1,
    step: 0.01,
  });
  plumes.addBinding(srgbColorTarget(uniforms.uTint.value), "value", {
    label: "Tint",
    view: "color",
    color: { type: "float" },
  });
  plumes.addBinding(uniforms.uBrightness, "value", {
    label: "Brightness",
    min: 0,
    max: 3,
    step: 0.01,
  });
  plumes.addBinding(uniforms.uAmbientSway, "value", {
    label: "Ambient sway",
    min: 0,
    max: 0.5,
    step: 0.01,
  });
  plumes.addBinding(uniforms.uGustLean, "value", {
    label: "Gust lean",
    min: 0,
    max: 1.5,
    step: 0.01,
  });
  plumes.addBinding(uniforms.uPlayerPush, "value", {
    label: "Player push",
    min: 0,
    max: 2,
    step: 0.01,
  });
  plumes.addBinding(uniforms.uFlutter, "value", {
    label: "Flutter",
    min: 0,
    max: 0.3,
    step: 0.005,
  });

  const birds = folder.addFolder({
    title: "Birds",
    expanded: false,
  });
  birds.addBinding(birdUniforms.uMinSize, "value", {
    label: "Min size",
    min: 0.05,
    max: 2,
    step: 0.01,
  });
  birds.addBinding(birdUniforms.uMaxSize, "value", {
    label: "Max size",
    min: 0.05,
    max: 2,
    step: 0.01,
  });
  birds.addBinding(birdUniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 8,
  });
  birds.addBinding(srgbColorTarget(birdUniforms.uColor.value), "value", {
    label: "Color",
    view: "color",
    color: { type: "float" },
  });
  birds.addBinding(srgbColorTarget(birdUniforms.uSecondColor.value), "value", {
    label: "Second color",
    view: "color",
    color: { type: "float" },
  });
};
