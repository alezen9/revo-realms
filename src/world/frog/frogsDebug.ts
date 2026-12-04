import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import type { Group } from "three";

import { srgbColorTarget } from "../../tooling/debug/tweakpaneColor";
import { motion, uniforms } from "./frogsConfig";

type ScalableFrog = {
  root: Group;
  size: number;
};

export const debugFrogs = (debugPanel: DebugPanel, frogs: ScalableFrog[]) => {
  const folder = debugPanel.world.addFolder({
    title: "Frogs",
    expanded: false,
  });
  const tintTarget = srgbColorTarget(uniforms.uTint.value);
  folder.addBinding(tintTarget, "value", {
    label: "Tint",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 5,
  });
  folder.addBinding(uniforms.uNormalScale, "value", {
    label: "Normal scale",
    min: 0,
    max: 4,
    step: 0.01,
  });
  folder.addBinding(motion, "jumpSpeed", {
    label: "Jump speed",
    min: 0.5,
    max: 3,
    step: 0.01,
  });
  const scale = { value: 1 };
  folder
    .addBinding(scale, "value", {
      label: "Scale",
      min: 0.5,
      max: 2,
      step: 0.01,
    })
    .on("change", ({ value }) => {
      for (const { root, size } of frogs) root.scale.setScalar(size * value);
    });
  return folder;
};
