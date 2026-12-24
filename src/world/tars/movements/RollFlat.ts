import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_SHARES, tarsBody, type TarsColumn } from "../TarsBody";

const { degToRad, randFloat } = MathUtils;

class RollFlat {
  isPlaying = false;
  private progress = 0;
  private secondsToSwing = 0;
  private swingAngle = 0;
  private lowerColumns: TarsColumn[] = [];

  start() {
    const side = Math.random() < 0.5 ? 1 : -1;
    this.isPlaying = true;
    this.progress = 0;
    this.secondsToSwing = randFloat(1.1, 1.6);
    this.swingAngle = side * degToRad(randFloat(30, 45));
    this.lowerColumns = tarsBody.findLowerColumns();
  }

  update() {
    this.progress += FIXED_DELTA / this.secondsToSwing;
    this.isPlaying = this.progress < 1;
    const swing = Math.sin(this.progress * Math.PI);
    for (const column of this.lowerColumns) {
      column.pivotHeightShare = PIVOT_HEIGHT_SHARES.feet;
      column.angle = swing * this.swingAngle;
    }
  }
}

export const rollFlat = new RollFlat();
