import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { debugPanel } from "../../engine/debug/DebugPanel";

let swordGraveyardFolder: DebugFolder | undefined;

export const getSwordGraveyardFolder = () => {
  swordGraveyardFolder ??= debugPanel.landmarks.addFolder({
    title: "Sword Graveyard",
    expanded: false,
  });
  return swordGraveyardFolder;
};
