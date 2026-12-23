import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, smoothstep } = MathUtils;

const SECONDS_TO_OPEN = 1.2;
const HINGE_HEIGHT_SHARE = 0.94;
const OPEN_ANGLE = -degToRad(84);
const HOP_IN_METERS = 1.5;

class RoofIdle {
  isPlaying = false;
  private isOpening = false;
  private open = 0;

  start() {
    this.isPlaying = true;
    this.isOpening = true;
  }

  stop() {
    this.isOpening = false;
  }

  update() {
    const change = FIXED_DELTA / SECONDS_TO_OPEN;
    this.open = clamp(this.open + (this.isOpening ? change : -change), 0, 1);
    this.isPlaying = this.open > 0;

    const [, innerRight, innerLeft] = tarsBody.columns;
    for (const column of [innerRight, innerLeft]) {
      column.pivotHeightShare = HINGE_HEIGHT_SHARE;
      column.angle = smoothstep(this.open, 0.25, 1) * OPEN_ANGLE;
      column.shift.y = Math.sin(this.open * Math.PI) * HOP_IN_METERS;
    }
  }
}

export const roofIdle = new RoofIdle();
