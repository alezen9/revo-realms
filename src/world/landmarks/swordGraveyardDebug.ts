import type { DebugFolder, DebugPanel } from "../../tooling/debug/DebugPanel";

const folders = new WeakMap<DebugPanel, DebugFolder>();

export const getSwordGraveyardFolder = (debugPanel: DebugPanel) => {
  const existing = folders.get(debugPanel);
  if (existing) return existing;
  const folder = debugPanel.landmarks.addFolder({
    title: "Sword Graveyard",
    expanded: false,
  });
  folders.set(debugPanel, folder);
  return folder;
};
