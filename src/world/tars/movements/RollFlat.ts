import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody, type TarsColumn } from "../TarsBody";

const { degToRad, randFloat } = MathUtils;

class RollFlat {
  isPlaying = false;
  private progress = 0;
  private secondsToSwing = 0;
  private largestSwingInRadians = 0;
  private lowerColumns: TarsColumn[] = [];

  start() {
    const direction = Math.random() < 0.5 ? 1 : -1;
    this.isPlaying = true;
    this.progress = 0;
    this.secondsToSwing = randFloat(1.1, 1.6);
    this.largestSwingInRadians = direction * degToRad(randFloat(30, 45));
    this.lowerColumns = tarsBody.findLowerColumns();
  }

  update() {
    const progress =
      this.progress + FIXED_DELTA_IN_SECONDS / this.secondsToSwing;
    this.progress = Math.min(progress, 1);
    this.isPlaying = this.progress < 1 || !tarsBody.isStill;
    const swingFactor = Math.sin(this.progress * Math.PI);
    for (const column of this.lowerColumns) {
      column.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.feet;
      column.swingInRadians = swingFactor * this.largestSwingInRadians;
    }
  }
}

export const rollFlat = new RollFlat();
