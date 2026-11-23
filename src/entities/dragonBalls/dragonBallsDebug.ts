import type { Mesh } from "three";
import { debugPanel, graphics } from "../../systems";
import { srgbColorTarget } from "../../systems/debug/tweakpaneColor";
import { uniforms } from "./dragonBallsConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

type ShadowSettings = { depthBias: number };
type StarSettings = { scale: number };

export const debugDragonBalls = (
  balls: Mesh[],
  shadowSettings: ShadowSettings,
  starSettings: StarSettings,
  onStarScaleChange: () => void,
  materials: WireframeToggle[],
) => {
  const folder = debugPanel.landmarks.addFolder({
    title: "Dragon Balls",
    expanded: false,
  });
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });
  const ball = folder.addFolder({ title: "Ball", expanded: false });
  const stars = folder.addFolder({ title: "Stars", expanded: false });
  const shadow = folder.addFolder({ title: "Shadow", expanded: false });
  ball.addBinding(srgbColorTarget(uniforms.uTint.value), "value", {
    label: "Tint",
    view: "color",
    color: { type: "float" },
  });
  ball.addBinding(uniforms.uTintDiffuseScale, "value", {
    label: "Tint diffuse scale",
    min: 0,
    max: 10,
  });
  ball.addBinding(srgbColorTarget(uniforms.uBorderColor.value), "value", {
    label: "Border color",
    view: "color",
    color: { type: "float" },
  });
  ball.addBinding(uniforms.uBorderDiffuseScale, "value", {
    label: "Border diffuse scale",
    min: 0,
    max: 10,
  });
  ball.addBinding(uniforms.uBorderSharpness, "value", {
    label: "Border sharpness",
    min: 0.5,
    max: 8,
  });
  stars.addBinding(srgbColorTarget(uniforms.uStarColor.value), "value", {
    label: "Color",
    view: "color",
    color: { type: "float" },
  });
  stars.addBinding(uniforms.uStarDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 10,
  });
  stars
    .addBinding(starSettings, "scale", {
      label: "Scale",
      min: 0.25,
      max: 2,
      step: 0.01,
    })
    .on("change", onStarScaleChange);
  ball.addBinding(uniforms.uSpecular, "value", {
    label: "Specular",
    min: 0,
    max: 10,
  });
  ball.addBinding(uniforms.uShininess, "value", {
    label: "Shininess",
    min: 1,
    max: 500,
  });
  ball.addBinding(uniforms.uOpacity, "value", {
    label: "Opacity",
    min: 0,
    max: 1,
  });
  folder.addBinding(uniforms.uFlightGlow, "value", {
    label: "Flight glow",
    min: 0,
    max: 30,
  });
  shadow.addBinding(uniforms.uShadowSoftness, "value", {
    label: "Softness",
    min: 0,
    max: 1,
  });
  shadow
    .addBinding(shadowSettings, "depthBias", {
      label: "Depth bias (m)",
      min: 0,
      max: 0.5,
      step: 0.005,
    })
    .on("change", ({ value }) => {
      for (const ball of balls)
        graphics.vsmPass.setCasterDepthBias(ball, value);
    });
};
