import { tarsBody } from "../TarsBody";
import { letThrough } from "./LetThrough";

class LoseBalance {
  isPlaying = false;

  start() {
    this.isPlaying = true;
  }

  update() {
    const hasSettled = tarsBody.isStill || tarsBody.isBackOnFeet;
    const isPlayerUnderneath =
      tarsBody.isUpright && letThrough.isPlayerAboutToHit;
    this.isPlaying = !hasSettled || isPlayerUnderneath;
  }
}

export const loseBalance = new LoseBalance();
