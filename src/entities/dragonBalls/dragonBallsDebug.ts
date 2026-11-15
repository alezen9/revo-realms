import type { Mesh } from "three";
import { debugPanel, graphics } from "../../systems";
import { srgbColorTarget } from "../../systems/debug/tweakpaneColor";
import { uniforms } from "./dragonBallsConfig";

type ShadowSettings = { depthBias: number };
type StarSettings = { scale: number };

export const debugDragonBalls = (
  balls: Mesh,
  shadowSettings: ShadowSettings,
  starSettings: StarSettings,
  onStarScaleChange: () => void,
) => {
  const folder = debugPanel.panel.addFolder({
    title: "🐉 Dragon Balls",
    expanded: false,
  });
  folder.addBinding(srgbColorTarget(uniforms.uTint.value), "value", {
    label: "Tint",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uTintDiffuseScale, "value", {
    label: "Tint diffuse scale",
    min: 0,
    max: 10,
  });
  folder.addBinding(srgbColorTarget(uniforms.uBorderColor.value), "value", {
    label: "Border color",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uBorderDiffuseScale, "value", {
    label: "Border diffuse scale",
    min: 0,
    max: 10,
  });
  folder.addBinding(uniforms.uBorderSharpness, "value", {
    label: "Border sharpness",
    min: 0.5,
    max: 8,
  });
  folder.addBinding(srgbColorTarget(uniforms.uStarColor.value), "value", {
    label: "Star color",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uStarDiffuseScale, "value", {
    label: "Star diffuse scale",
    min: 0,
    max: 10,
  });
  folder
    .addBinding(starSettings, "scale", {
      label: "Star size",
      min: 0.25,
      max: 2,
      step: 0.01,
    })
    .on("change", onStarScaleChange);
  folder.addBinding(uniforms.uSpecular, "value", {
    label: "Specular",
    min: 0,
    max: 10,
  });
  folder.addBinding(uniforms.uShininess, "value", {
    label: "Shininess",
    min: 1,
    max: 500,
  });
  folder.addBinding(uniforms.uOpacity, "value", {
    label: "Opacity",
    min: 0,
    max: 1,
  });
  folder.addBinding(uniforms.uShadowSoftness, "value", {
    label: "Shadow softness",
    min: 0,
    max: 1,
  });
  folder
    .addBinding(shadowSettings, "depthBias", {
      label: "Shadow bias (m)",
      min: 0,
      max: 0.5,
      step: 0.005,
    })
    .on("change", ({ value }) => {
      graphics.vsmPass.setCasterDepthBias(balls, value);
    });
};
