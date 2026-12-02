import { debugPanel } from "../../../systems";
import { uniforms } from "./flag/expedition33FlagConfig";
import { petalUniforms } from "./petals/expedition33PetalsConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

export const debugExpedition33Flag = (materials: WireframeToggle[]) => {
  const folder = debugPanel.landmarks.addFolder({
    title: "Expedition 33",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  const cloth = folder.addFolder({
    title: "Cloth simulation",
    expanded: false,
  });
  const material = folder.addFolder({ title: "Flag", expanded: false });
  cloth.addBinding(uniforms.uWindResponse, "value", {
    label: "Wind response",
    min: 0,
    max: 2,
  });
  cloth.addBinding(uniforms.uDrag, "value", {
    label: "Drag",
    min: 0,
    max: 10,
  });
  cloth.addBinding(uniforms.uLift, "value", {
    label: "Lift",
    min: 0,
    max: 10,
  });
  cloth.addBinding(uniforms.uGustStrength, "value", {
    label: "Gust strength",
    min: 0,
    max: 1,
  });
  cloth.addBinding(uniforms.uGustSpeed, "value", {
    label: "Gust speed",
    min: 0,
    max: 1,
  });
  cloth.addBinding(uniforms.uGravity, "value", {
    label: "Gravity",
    min: 0,
    max: 20,
  });
  cloth.addBinding(uniforms.uDamping, "value", {
    label: "Damping",
    min: 0,
    max: 8,
  });
  cloth.addBinding(uniforms.uCollisionPadding, "value", {
    label: "Collision padding",
    min: 0,
    max: 1,
  });
  material.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 6,
  });
  material.addBinding(uniforms.uEmissiveScale, "value", {
    label: "Emissive scale",
    min: 0,
    max: 40,
  });

  const petals = folder.addFolder({
    title: "Petals",
    expanded: false,
  });
  petals.addBinding(petalUniforms.uCalmShedRate, "value", {
    label: "Calm shed rate",
    min: 0,
    max: 0.1,
  });
  petals.addBinding(petalUniforms.uWindShedRate, "value", {
    label: "Wind shed rate",
    min: 0,
    max: 0.02,
    step: 0.0001,
  });
  petals.addBinding(petalUniforms.uShedWindSpeed, "value", {
    label: "Shed wind speed",
    min: 0,
    max: 15,
  });
  petals.addBinding(petalUniforms.uFallSpeed, "value", {
    label: "Fall speed",
    min: 0,
    max: 3,
  });
  petals.addBinding(petalUniforms.uWindCatch, "value", {
    label: "Wind catch",
    min: 0,
    max: 1.5,
  });
  petals.addBinding(petalUniforms.uSway, "value", {
    label: "Sway",
    min: 0,
    max: 3,
  });
  petals.addBinding(petalUniforms.uSpin, "value", {
    label: "Spin",
    min: 0,
    max: 6,
  });
  petals.addBinding(petalUniforms.uAirDrag, "value", {
    label: "Air drag",
    min: 0.1,
    max: 6,
  });
  petals.addBinding(petalUniforms.uSize, "value", {
    label: "Size",
    min: 0.05,
    max: 0.6,
    step: 0.01,
  });
  petals.addBinding(petalUniforms.uWhiteShare, "value", {
    label: "White share",
    min: 0,
    max: 1,
    step: 0.01,
  });
  petals.addBinding(petalUniforms.uBordeaux, "value", {
    label: "Bordeaux",
    view: "color",
    color: { type: "float" },
  });
  petals.addBinding(petalUniforms.uWhite, "value", {
    label: "White",
    view: "color",
    color: { type: "float" },
  });
};
