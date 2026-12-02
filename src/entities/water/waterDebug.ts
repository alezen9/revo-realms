import { debugPanel } from "../../systems";
import { rippleConfig, uniforms } from "./waterConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

export const debugWater = (materials: WireframeToggle[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Water",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });

  const ripples = folder.addFolder({ title: "Ripples", expanded: true });
  ripples.addBinding(rippleConfig, "strength", {
    label: "Strength",
    min: 0,
    max: 1,
    step: 0.01,
  });
  ripples.addBinding(rippleConfig, "speed", {
    label: "Speed",
    min: 0.5,
    max: 6,
    step: 0.1,
  });
  ripples.addBinding(rippleConfig, "lifetime", {
    label: "Lifetime",
    min: 0.5,
    max: 8,
    step: 0.1,
  });
  ripples.addBinding(rippleConfig, "splashStrength", {
    label: "Frog splash",
    min: 0,
    max: 1,
    step: 0.01,
  });
  ripples.addBinding(uniforms.uRippleShading, "value", {
    label: "Shading",
    min: 0,
    max: 1,
    step: 0.01,
  });
  ripples.addBinding(uniforms.uRippleRefraction, "value", {
    label: "Refraction",
    min: 0,
    max: 1,
    step: 0.01,
  });
  ripples.addBinding(uniforms.uPlayerRippleRefraction, "value", {
    label: "Under player",
    min: 0,
    max: 1,
    step: 0.01,
  });
  ripples.addBinding(uniforms.uPlayerRefractionReach, "value", {
    label: "Player fade",
    min: 0,
    max: 5,
    step: 0.1,
  });

  const waves = folder.addFolder({
    title: "Waves",
    expanded: true,
  });

  waves.addBinding(uniforms.uSpeed, "value", {
    label: "Speed",
  });
  waves.addBinding(uniforms.uNormalScale, "value", {
    label: "Normal scale",
  });
  waves.addBinding(uniforms.uUvScale, "value", {
    label: "UV scale",
  });

  const highlights = folder.addFolder({
    title: "Highlights",
    expanded: true,
  });

  highlights.addBinding(uniforms.uShininess, "value", {
    label: "Shininess",
  });
  highlights.addBinding(uniforms.uHighlightsGlow, "value", {
    label: "Highlights glow",
  });
  highlights.addBinding(uniforms.uHighlightFresnelInfluence, "value", {
    label: "Highlight fresnel influence",
  });
  highlights.addBinding(uniforms.uHighlightTint, "value", {
    label: "Highlight tint",
    view: "color",
    color: { type: "float" },
  });
  highlights.addBinding(uniforms.uHighlightsSpread, "value", {
    label: "Highlights spread",
  });
  highlights.addBinding(uniforms.uHighlightsDepthOpacityScale, "value", {
    label: "Highlights depth opacity scale",
    step: 0.001,
  });

  const reflectionsAndRefraction = folder.addFolder({
    title: "Reflections / Refraction",
    expanded: true,
  });
  reflectionsAndRefraction.addBinding(uniforms.uRefractionStrength, "value", {
    label: "Refraction strength",
  });
  reflectionsAndRefraction.addBinding(uniforms.uReflectionDistortion, "value", {
    label: "Reflection distortion",
    min: 0,
    max: 4,
    step: 0.01,
  });
  reflectionsAndRefraction.addBinding(uniforms.uFresnelScale, "value", {
    label: "Fresnel scale",
  });

  const beerLambert = folder.addFolder({
    title: "Beer-Lambert",
    expanded: true,
  });
  beerLambert.addBinding(uniforms.uInscatterStrength, "value", {
    label: "Inscatter strength",
  });
  beerLambert.addBinding(uniforms.uInscatterTint, "value", {
    label: "Inscatter tint",
    view: "color",
    color: { type: "float" },
  });
  beerLambert.addBinding(uniforms.uAbsorptionRGB, "value", {
    label: "Absorption RGB",
  });
  beerLambert.addBinding(uniforms.uAbsorptionScale, "value", {
    label: "Absorption scale",
  });

  const general = folder.addFolder({
    title: "General",
    expanded: true,
  });
  general.addBinding(uniforms.uMinOpacity, "value", {
    label: "Min opacity",
  });
  general.addBinding(uniforms.uMinDist, "value", {
    label: "Min distance",
  });
  general.addBinding(uniforms.uMaxDist, "value", {
    label: "Max distance",
  });
  general.addBinding(uniforms.uDepthDistance, "value", {
    label: "Depth distance",
  });
  general.addBinding(uniforms.uDepthOpacityScale, "value", {
    label: "Depth opacity scale",
  });
};
