import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, randFloat, randInt } = MathUtils;

const SECONDS_BETWEEN_ROLLS = 0.3;

class DrumIdle {
  isPlaying = false;
  private seconds = 0;
  private rolls = 0;
  private isRightToLeft = false;
  private liftInMeters = 0;
  private secondsPerTap = 0;
  private secondsBetweenTaps = 0;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.rolls = randInt(2, 4);
    this.isRightToLeft = Math.random() < 0.5;
    this.liftInMeters = randFloat(0.28, 0.6);
    this.secondsPerTap = randFloat(0.26, 0.4);
    this.secondsBetweenTaps = randFloat(0.1, 0.22);
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    const lastIndex = tarsBody.columns.length - 1;
    const secondsToLastTap = lastIndex * this.secondsBetweenTaps;
    const secondsPerRoll =
      secondsToLastTap + this.secondsPerTap + SECONDS_BETWEEN_ROLLS;
    this.seconds += FIXED_DELTA_IN_SECONDS;
    if (this.seconds > this.rolls * secondsPerRoll) return this.stop();

    const secondsInRoll = this.seconds % secondsPerRoll;
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const tapIndex = this.isRightToLeft ? lastIndex - index : index;
      const secondsInTap = secondsInRoll - tapIndex * this.secondsBetweenTaps;
      const tapProgress = clamp(secondsInTap / this.secondsPerTap, 0, 1);
      const liftFactor = Math.sin(tapProgress * Math.PI);
      tarsBody.columns[index].shift.y = liftFactor * this.liftInMeters;
    }
  }
}

export const drumIdle = new DrumIdle();
