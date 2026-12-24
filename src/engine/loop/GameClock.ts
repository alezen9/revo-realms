import { Timer } from "three";
import { eventBus } from "../events/EventBus";
import { input } from "../input/Input";
import { uGameDeltaTimeInSeconds, uGameTimeInSeconds } from "./gameTime";

const LONGEST_FRAME_IN_SECONDS = 1 / 15;
const SLOW_MOTION_SPEED = 0.125;

export class GameClock {
  private readonly timer = new Timer();
  isPaused = false;
  isSlowMotion = false;

  constructor() {
    this.timer.connect(document);
    input.onKeyDown("KeyP", this.togglePause);
    input.onKeyDown("KeyT", this.toggleSlowMotion);
  }

  update(timestamp: DOMHighResTimeStamp) {
    this.timer.update(timestamp);
    if (this.isPaused) return;

    const realDeltaInSeconds = Math.min(
      this.timer.getDelta(),
      LONGEST_FRAME_IN_SECONDS,
    );
    const speed = this.isSlowMotion ? SLOW_MOTION_SPEED : 1;
    uGameDeltaTimeInSeconds.value = realDeltaInSeconds * speed;
    uGameTimeInSeconds.value += realDeltaInSeconds * speed;
  }

  togglePause = () => {
    this.isPaused = !this.isPaused;
    eventBus.emit("engine-pause-change", this.isPaused);
  };

  setSlowMotionEnabled(isSlowMotion: boolean) {
    this.isSlowMotion = isSlowMotion;
  }

  private toggleSlowMotion = () => {
    if (this.isPaused) return;
    this.isSlowMotion = !this.isSlowMotion;
  };
}

export const gameClock = new GameClock();
