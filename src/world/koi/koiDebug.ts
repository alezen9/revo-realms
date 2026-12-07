import { uniforms } from "./koiConfig";
import { debugPanel } from "../../engine/debug/DebugPanel";

export const debugKoi = () => {
  const folder = debugPanel.world.addFolder({
    title: "Koi",
    expanded: false,
  });
  folder.addBinding(uniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
  });
  return folder;
};
