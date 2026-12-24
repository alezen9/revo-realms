import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, randFloat, randInt } = MathUtils;

const SECONDS_BETWEEN_ROLLS = 0.3;

class DrumIdle {
  isPlaying = false;
  private seconds = 0;
  private rolls = 0;
  private isFromLeft = false;
  private liftInMeters = 0;
  private secondsPerFinger = 0;
  private secondsBetweenFingers = 0;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.rolls = randInt(2, 4);
    this.isFromLeft = Math.random() < 0.5;
    this.liftInMeters = randFloat(0.28, 0.6);
    this.secondsPerFinger = randFloat(0.26, 0.4);
    this.secondsBetweenFingers = randFloat(0.1, 0.22);
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    const lastFinger = tarsBody.columns.length - 1;
    const secondsToLastFinger = lastFinger * this.secondsBetweenFingers;
    const secondsPerRoll =
      secondsToLastFinger + this.secondsPerFinger + SECONDS_BETWEEN_ROLLS;
    this.seconds += FIXED_DELTA;
    if (this.seconds > this.rolls * secondsPerRoll) return this.stop();

    const rollSeconds = this.seconds % secondsPerRoll;
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const finger = this.isFromLeft ? lastFinger - index : index;
      const fingerSeconds = rollSeconds - finger * this.secondsBetweenFingers;
      const progress = clamp(fingerSeconds / this.secondsPerFinger, 0, 1);
      const lift = Math.sin(progress * Math.PI);
      tarsBody.columns[index].shift.y = lift * this.liftInMeters;
    }
  }
}

export const drumIdle = new DrumIdle();
