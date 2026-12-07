import type { DebugFolder, DebugPanel } from "../../engine/debug/DebugPanel";
import { debugPanel } from "../../engine/debug/DebugPanel";

const folders = new WeakMap<DebugPanel, DebugFolder>();

export const getSwordGraveyardFolder = () => {
  const existing = folders.get(debugPanel);
  if (existing) return existing;
  const folder = debugPanel.landmarks.addFolder({
    title: "Sword Graveyard",
    expanded: false,
  });
  folders.set(debugPanel, folder);
  return folder;
};
