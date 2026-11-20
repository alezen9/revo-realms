import { debugPanel } from "../../../systems";
import { gustUniforms } from "../wind";
import { srgbColorTarget } from "../../../systems/debug/tweakpaneColor";
import type { GrassConfig, GrassUniforms } from "./grassConfig";
import type { WireframeToggle } from "../../../systems/rendering/WireframeMaterials";

export const debugGrass = (
  uniforms: GrassUniforms,
  config: GrassConfig,
  materials: WireframeToggle[],
) => {
  const folder = debugPanel.world.addFolder({
    title: "Grass",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      // ignore apparent extra triangles in wireframe due to indirect indexing
      for (const material of materials) material.toggleWireframe();
    });

  const growth = folder.addFolder({ title: "Growth" });
  growth.addBinding(uniforms.uBladeMinScale, "value", {
    label: "Short patch height",
    min: 0,
    max: 5,
    step: 0.01,
  });
  growth.addBinding(uniforms.uBladeMaxScale, "value", {
    label: "Tall patch height",
    min: 0,
    max: 5,
    step: 0.01,
  });
  growth.addBinding(uniforms.uBladeWidth, "value", {
    label: "Blade width",
    min: 0.01,
    max: 0.3,
    step: 0.005,
  });
  growth.addBinding(uniforms.uTuftSpread, "value", {
    label: "Tuft spread",
    min: 0,
    max: 1,
    step: 0.01,
  });
  growth.addBinding(uniforms.uBladeDroop, "value", {
    label: "Blade droop",
    min: 0,
    max: 4,
    step: 0.01,
  });
  growth.addBinding(uniforms.uBaseBending, "value", {
    label: "Curl",
    min: -Math.PI * 2,
    max: Math.PI * 2,
    step: 0.01,
  });
  growth.addBinding(uniforms.uSpriteRotationRandomness, "value", {
    label: "Rotation randomness",
    min: 0,
    max: Math.PI * 0.5,
    step: 0.01,
  });
  growth.addBinding(uniforms.uBendDropStrength, "value", {
    label: "Bend drop",
    min: 0,
    max: 4,
    step: 0.05,
  });

  const wind = folder.addFolder({ title: "Wind" });
  wind.addBinding(uniforms.uAmbientAmount, "value", {
    label: "Ambient amount",
    min: 0,
    max: 1,
    step: 0.01,
  });
  wind.addBinding(uniforms.uAmbientSpeed, "value", {
    label: "Ambient speed",
    min: 0,
    max: 10,
    step: 0.05,
  });
  wind.addBinding(uniforms.uDirectionalStrength, "value", {
    label: "Directional strength",
    min: 0,
    max: 10,
    step: 0.05,
  });
  wind.addBinding(gustUniforms.uGustTravelSpeed, "value", {
    label: "Gust travel speed",
    min: 0,
    max: 30,
    step: 0.1,
  });
  wind.addBinding(gustUniforms.uGustSize, "value", {
    label: "Gust size",
    min: 1,
    max: 60,
    step: 0.5,
  });
  wind.addBinding(gustUniforms.uGustContrast, "value", {
    label: "Gust contrast",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const trail = folder.addFolder({ title: "Trail" });
  trail.addBinding(uniforms.uTrailRadius, "value", {
    label: "Radius",
    min: 0,
    max: 2,
    step: 0.01,
  });
  trail.addBinding(uniforms.uTrailRemainingHeight, "value", {
    label: "Remaining height",
    min: 0,
    max: 1,
    step: 0.01,
  });
  trail.addBinding(uniforms.uTrailRecoverySeconds, "value", {
    label: "Recovery seconds",
    min: 0.1,
    max: 15,
    step: 0.1,
  });

  const color = folder.addFolder({ title: "Color" });
  color.addBinding(srgbColorTarget(uniforms.uTipColor.value), "value", {
    label: "Tip",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uBaseColor.value), "value", {
    label: "Base",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uBaseColorDark.value), "value", {
    label: "Base dark",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uWarmColor.value), "value", {
    label: "Warm",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(uniforms.uRustColor.value), "value", {
    label: "Rust",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(uniforms.uColorMixFactor, "value", {
    label: "Color mix factor",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(uniforms.uColorVariationStrength, "value", {
    label: "Color variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(uniforms.uBladeToneVariation, "value", {
    label: "Blade tone variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(uniforms.uWarmVariationStrength, "value", {
    label: "Warm variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(uniforms.uRustVariationStrength, "value", {
    label: "Rust variation",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const lighting = folder.addFolder({
    title: "Lighting",
  });
  lighting.addBinding(uniforms.uDiffuseContrast, "value", {
    label: "Diffuse contrast",
    min: 0,
    max: 1,
    step: 0.01,
  });
  lighting.addBinding(uniforms.uLightExposure, "value", {
    label: "Light exposure",
    min: 0,
    max: 3,
    step: 0.01,
  });
  lighting.addBinding(uniforms.uHighlightStrength, "value", {
    label: "Highlight strength",
    min: 0,
    max: 0.5,
    step: 0.005,
  });
  lighting.addBinding(uniforms.uBacklightStrength, "value", {
    label: "Backlight strength",
    min: 0,
    max: 1,
    step: 0.01,
  });
  lighting.addBinding(uniforms.uTuftRoundness, "value", {
    label: "Tuft roundness",
    min: 0,
    max: 2,
    step: 0.01,
  });
  lighting.addBinding(uniforms.uWidthRoundness, "value", {
    label: "Width roundness",
    min: 0,
    max: 3,
    step: 0.01,
  });
  lighting.addBinding(uniforms.uWindExposure, "value", {
    label: "Wind exposure",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const ao = folder.addFolder({ title: "AO" });
  ao.addBinding(uniforms.uAoScale, "value", {
    label: "Scale",
    min: 0,
    max: 5,
    step: 0.01,
  });
  ao.addBinding(uniforms.uAoRimSmoothness, "value", {
    label: "Rim smoothness",
    min: 0,
    max: 5,
    step: 0.01,
  });
  ao.addBinding(uniforms.uAoRadius, "value", {
    label: "Radius",
    min: 0,
    max: config.TILE_HALF_SIZE,
    step: 0.1,
  });

  const quality = folder.addFolder({ title: "Quality" });
  quality
    .addBinding({ enabled: false }, "enabled", {
      label: "Show LOD colors",
    })
    .on("change", ({ value }) => {
      uniforms.uLodDebugEnabled.value = Number(value);
    });
  quality.addBinding(uniforms.uLod0PixelHeight, "value", {
    label: "High detail height (px)",
    min: 16,
    max: 1024,
    step: 1,
  });
  quality.addBinding(uniforms.uLod1PixelHeight, "value", {
    label: "Medium detail height (px)",
    min: 8,
    max: 512,
    step: 1,
  });
  quality.addBinding(uniforms.uLod0Radius, "value", {
    label: "High detail radius",
    min: 0,
    max: config.TILE_HALF_SIZE,
    step: 0.5,
  });
  quality.addBinding(uniforms.uLod1Radius, "value", {
    label: "Medium detail radius",
    min: 0,
    max: config.TILE_HALF_SIZE,
    step: 0.5,
  });
  quality.addBinding(uniforms.uFullDensityRadius, "value", {
    label: "Full density radius",
    min: 0,
    max: config.TILE_SIZE,
    step: 0.1,
  });
  quality.addBinding(uniforms.uDensityFalloffRadius, "value", {
    label: "Density falloff radius",
    min: 0,
    max: config.TILE_SIZE,
    step: 0.1,
  });
  quality.addBinding(uniforms.uFarDensity, "value", {
    label: "Far density",
    min: 0,
    max: 1,
    step: 0.01,
  });
  quality.addBinding(uniforms.uWidthFarGain, "value", {
    label: "Width far gain",
    min: 1,
    max: 10,
    step: 0.05,
  });
  quality.addBinding(uniforms.uWidthNearRadius, "value", {
    label: "Width near radius",
    min: 0,
    max: config.TILE_HALF_SIZE,
    step: 0.5,
  });
  quality.addBinding(uniforms.uWidthFarRadius, "value", {
    label: "Width far radius",
    min: 0,
    max: config.TILE_HALF_SIZE,
    step: 0.5,
  });
};
