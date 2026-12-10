import { debugPanel } from "../../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../../engine/debug/tweakpaneColor";
import { gustUniforms } from "../../Wind";
import { TILE_HALF_SIZE, TILE_SIZE, grassUniforms } from "./GrassCompute";

export const debugGrass = () => {
  const folder = debugPanel.world.addFolder({
    title: "Grass",
    expanded: false,
  });

  const growth = folder.addFolder({ title: "Growth" });
  growth.addBinding(grassUniforms.uBladeMinScale, "value", {
    label: "Short patch height",
    min: 0,
    max: 5,
    step: 0.01,
  });
  growth.addBinding(grassUniforms.uBladeMaxScale, "value", {
    label: "Tall patch height",
    min: 0,
    max: 5,
    step: 0.01,
  });
  growth.addBinding(grassUniforms.uBladeWidth, "value", {
    label: "Blade width",
    min: 0.01,
    max: 0.3,
    step: 0.005,
  });
  growth.addBinding(grassUniforms.uTuftSpread, "value", {
    label: "Tuft spread",
    min: 0,
    max: 1,
    step: 0.01,
  });
  growth.addBinding(grassUniforms.uBladeDroop, "value", {
    label: "Blade droop",
    min: 0,
    max: 4,
    step: 0.01,
  });
  growth.addBinding(grassUniforms.uBaseBending, "value", {
    label: "Curl",
    min: -Math.PI * 2,
    max: Math.PI * 2,
    step: 0.01,
  });
  growth.addBinding(grassUniforms.uSpriteRotationRandomness, "value", {
    label: "Rotation randomness",
    min: 0,
    max: Math.PI * 0.5,
    step: 0.01,
  });
  growth.addBinding(grassUniforms.uBendDropStrength, "value", {
    label: "Bend drop",
    min: 0,
    max: 4,
    step: 0.05,
  });

  const wind = folder.addFolder({ title: "Wind" });
  wind.addBinding(grassUniforms.uAmbientAmount, "value", {
    label: "Ambient amount",
    min: 0,
    max: 1,
    step: 0.01,
  });
  wind.addBinding(grassUniforms.uAmbientSpeed, "value", {
    label: "Ambient speed",
    min: 0,
    max: 10,
    step: 0.05,
  });
  wind.addBinding(grassUniforms.uDirectionalStrength, "value", {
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
  trail.addBinding(grassUniforms.uTrailRadius, "value", {
    label: "Radius",
    min: 0,
    max: 2,
    step: 0.01,
  });
  trail.addBinding(grassUniforms.uTrailRemainingHeight, "value", {
    label: "Remaining height",
    min: 0,
    max: 1,
    step: 0.01,
  });
  trail.addBinding(grassUniforms.uTrailRecoverySeconds, "value", {
    label: "Recovery seconds",
    min: 0.1,
    max: 15,
    step: 0.1,
  });

  const color = folder.addFolder({ title: "Color" });
  color.addBinding(srgbColorTarget(grassUniforms.uTipColor.value), "value", {
    label: "Tip",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(grassUniforms.uBaseColor.value), "value", {
    label: "Base",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(
    srgbColorTarget(grassUniforms.uBaseColorDark.value),
    "value",
    {
      label: "Base dark",
      view: "color",
      color: { type: "float" },
    },
  );
  color.addBinding(srgbColorTarget(grassUniforms.uWarmColor.value), "value", {
    label: "Warm",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(grassUniforms.uRustColor.value), "value", {
    label: "Rust",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(grassUniforms.uColorMixFactor, "value", {
    label: "Color mix factor",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassUniforms.uColorVariationStrength, "value", {
    label: "Color variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassUniforms.uBladeToneVariation, "value", {
    label: "Blade tone variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassUniforms.uWarmVariationStrength, "value", {
    label: "Warm variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassUniforms.uRustVariationStrength, "value", {
    label: "Rust variation",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const lighting = folder.addFolder({
    title: "Lighting",
  });
  lighting.addBinding(grassUniforms.uDiffuseContrast, "value", {
    label: "Diffuse contrast",
    min: 0,
    max: 1,
    step: 0.01,
  });
  lighting.addBinding(grassUniforms.uLightExposure, "value", {
    label: "Light exposure",
    min: 0,
    max: 3,
    step: 0.01,
  });
  lighting.addBinding(grassUniforms.uHighlightStrength, "value", {
    label: "Highlight strength",
    min: 0,
    max: 0.5,
    step: 0.005,
  });
  lighting.addBinding(grassUniforms.uBacklightStrength, "value", {
    label: "Backlight strength",
    min: 0,
    max: 1,
    step: 0.01,
  });
  lighting.addBinding(grassUniforms.uTuftRoundness, "value", {
    label: "Tuft roundness",
    min: 0,
    max: 2,
    step: 0.01,
  });
  lighting.addBinding(grassUniforms.uWidthRoundness, "value", {
    label: "Width roundness",
    min: 0,
    max: 3,
    step: 0.01,
  });
  lighting.addBinding(grassUniforms.uWindExposure, "value", {
    label: "Wind exposure",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const ao = folder.addFolder({ title: "AO" });
  ao.addBinding(grassUniforms.uAoScale, "value", {
    label: "Scale",
    min: 0,
    max: 5,
    step: 0.01,
  });
  ao.addBinding(grassUniforms.uAoRimSmoothness, "value", {
    label: "Rim smoothness",
    min: 0,
    max: 5,
    step: 0.01,
  });
  ao.addBinding(grassUniforms.uAoRadius, "value", {
    label: "Radius",
    min: 0,
    max: TILE_HALF_SIZE,
    step: 0.1,
  });

  const quality = folder.addFolder({ title: "Quality" });
  quality
    .addBinding({ enabled: false }, "enabled", {
      label: "Show LOD colors",
    })
    .on("change", ({ value }) => {
      grassUniforms.uLodDebugEnabled.value = Number(value);
    });
  quality.addBinding(grassUniforms.uLod0PixelHeight, "value", {
    label: "High detail height (px)",
    min: 16,
    max: 1024,
    step: 1,
  });
  quality.addBinding(grassUniforms.uLod1PixelHeight, "value", {
    label: "Medium detail height (px)",
    min: 8,
    max: 512,
    step: 1,
  });
  quality.addBinding(grassUniforms.uLod0Radius, "value", {
    label: "High detail radius",
    min: 0,
    max: TILE_HALF_SIZE,
    step: 0.5,
  });
  quality.addBinding(grassUniforms.uLod1Radius, "value", {
    label: "Medium detail radius",
    min: 0,
    max: TILE_HALF_SIZE,
    step: 0.5,
  });
  quality.addBinding(grassUniforms.uFullDensityRadius, "value", {
    label: "Full density radius",
    min: 0,
    max: TILE_SIZE,
    step: 0.1,
  });
  quality.addBinding(grassUniforms.uDensityFalloffRadius, "value", {
    label: "Density falloff radius",
    min: 0,
    max: TILE_SIZE,
    step: 0.1,
  });
  quality.addBinding(grassUniforms.uFarDensity, "value", {
    label: "Far density",
    min: 0,
    max: 1,
    step: 0.01,
  });
  quality.addBinding(grassUniforms.uWidthFarGain, "value", {
    label: "Width far gain",
    min: 1,
    max: 10,
    step: 0.05,
  });
  quality.addBinding(grassUniforms.uWidthNearRadius, "value", {
    label: "Width near radius",
    min: 0,
    max: TILE_HALF_SIZE,
    step: 0.5,
  });
  quality.addBinding(grassUniforms.uWidthFarRadius, "value", {
    label: "Width far radius",
    min: 0,
    max: TILE_HALF_SIZE,
    step: 0.5,
  });
};
