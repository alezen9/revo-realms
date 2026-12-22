import { debugPanel } from "../../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../../engine/debug/tweakpaneColor";
import { grassColors } from "./grassColor";
import { grassUniforms } from "./GrassCompute";
import type { GrassMaterial } from "./GrassMaterial";
import { LONGEST_RECOVERY_IN_SECONDS, trailUniforms } from "./Trail";

export const debugGrass = (material: GrassMaterial) => {
  const folder = debugPanel.world.addFolder({
    title: "Grass",
    expanded: false,
  });

  const shape = folder.addFolder({ title: "Shape" });
  shape.addBinding(grassUniforms.uShortestBlade, "value", {
    label: "Shortest blade",
    min: 0.1,
    max: 3,
    step: 0.01,
  });
  shape.addBinding(grassUniforms.uTallestBlade, "value", {
    label: "Tallest blade",
    min: 0.5,
    max: 8,
    step: 0.05,
  });
  shape.addBinding(grassUniforms.uBladeWidth, "value", {
    label: "Blade width",
    min: 0.01,
    max: 0.2,
    step: 0.001,
  });
  shape.addBinding(grassUniforms.uWidthVariation, "value", {
    label: "Width variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  shape.addBinding(grassUniforms.uFarWidthGain, "value", {
    label: "Width far away",
    min: 1,
    max: 10,
    step: 0.05,
  });
  shape.addBinding(grassUniforms.uScatterInCells, "value", {
    label: "Scatter",
    min: 0,
    max: 6,
    step: 0.05,
  });
  shape.addBinding(material.uTilt, "value", {
    label: "Tilt",
    min: 0,
    max: 1.5,
    step: 0.01,
  });
  shape.addBinding(material.uCurve, "value", {
    label: "Curve",
    min: 0,
    max: 3,
    step: 0.01,
  });

  const wind = folder.addFolder({ title: "Wind" });
  wind.addBinding(grassUniforms.uLeanPerWind, "value", {
    label: "Lean strength",
    min: 0,
    max: 0.03,
    step: 0.0001,
  });
  wind.addBinding(grassUniforms.uStrongestLean, "value", {
    label: "Strongest lean",
    min: 0.1,
    max: 1.5,
    step: 0.01,
  });
  wind.addBinding(grassUniforms.uCalmSway, "value", {
    label: "Sway in calm air",
    min: 0,
    max: 5,
    step: 0.05,
  });
  wind.addBinding(grassUniforms.uWindySway, "value", {
    label: "Extra sway in wind",
    min: 0,
    max: 1.5,
    step: 0.01,
  });
  wind.addBinding(grassUniforms.uSwaySpeed, "value", {
    label: "Sway speed",
    min: 0,
    max: 4,
    step: 0.05,
  });

  const trail = folder.addFolder({ title: "Trail" });
  trail.addBinding(trailUniforms.uPressRadius, "value", {
    label: "Radius",
    min: 0.1,
    max: 1.35,
    step: 0.01,
  });
  trail.addBinding(grassUniforms.uPressedHeight, "value", {
    label: "Remaining height",
    min: 0,
    max: 1,
    step: 0.01,
  });
  trail.addBinding(trailUniforms.uRecoverySeconds, "value", {
    label: "Recovery seconds",
    min: 0.1,
    max: LONGEST_RECOVERY_IN_SECONDS,
    step: 0.1,
  });

  const color = folder.addFolder({ title: "Color" });
  color.addBinding(srgbColorTarget(grassColors.uDark.value), "value", {
    label: "Dark patches",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(grassColors.uGreen.value), "value", {
    label: "Main color",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(grassColors.uTip.value), "value", {
    label: "Tips",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(grassColors.uWarm.value), "value", {
    label: "Warm patches",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(srgbColorTarget(grassColors.uRust.value), "value", {
    label: "Rust patches",
    view: "color",
    color: { type: "float" },
  });
  color.addBinding(grassColors.uGreenVariation, "value", {
    label: "Main color variation",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassColors.uTipAmount, "value", {
    label: "Tips amount",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassColors.uWarmAmount, "value", {
    label: "Warm amount",
    min: 0,
    max: 1,
    step: 0.01,
  });
  color.addBinding(grassColors.uRustAmount, "value", {
    label: "Rust amount",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const light = folder.addFolder({ title: "Light" });
  light.addBinding(material.uSunBrightness, "value", {
    label: "Sun brightness",
    min: 0,
    max: 4,
    step: 0.01,
  });
  light.addBinding(material.uSkyBrightness, "value", {
    label: "Sky brightness",
    min: 0,
    max: 4,
    step: 0.01,
  });
  light.addBinding(material.uSunWrap, "value", {
    label: "Sun softness",
    min: 0,
    max: 2,
    step: 0.01,
  });
  light.addBinding(material.uSunThrough, "value", {
    label: "Sun through blades",
    min: 0,
    max: 3,
    step: 0.01,
  });
  light.addBinding(material.uTuftRoundness, "value", {
    label: "Tuft roundness",
    min: 0,
    max: 3,
    step: 0.01,
  });
  light.addBinding(material.uBladeRoundness, "value", {
    label: "Blade roundness",
    min: 0,
    max: 3,
    step: 0.01,
  });

  const occlusion = folder.addFolder({ title: "Ambient occlusion" });
  occlusion.addBinding(material.uShade, "value", {
    label: "Strength",
    min: 0,
    max: 4,
    step: 0.01,
  });
  occlusion.addBinding(material.uShortGrassShade, "value", {
    label: "Extra on short grass",
    min: 0,
    max: 1,
    step: 0.01,
  });

  const detail = folder.addFolder({ title: "Detail" });
  detail.addBinding(grassUniforms.uSevenSegmentsFromPixels, "value", {
    label: "7 segments from (pixels)",
    min: 10,
    max: 400,
    step: 1,
  });
  detail.addBinding(grassUniforms.uFourSegmentsFromPixels, "value", {
    label: "4 segments from (pixels)",
    min: 5,
    max: 200,
    step: 1,
  });
};
