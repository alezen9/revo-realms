import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, smoothstep } = MathUtils;

const SECONDS_TO_SIT_DOWN = 1.2;
const FEET_HEIGHT_SHARE = 0;
const HINGE_HEIGHT_SHARE = 0.94;
const SIT_ANGLE = degToRad(40);
const STEP_HEIGHT_IN_METERS = 0.6;
const BREATH_ANGLE = degToRad(1.2);
const SECONDS_PER_BREATH = 3.5;

class SitIdle {
  isPlaying = false;
  private isSittingDown = false;
  private seated = 0;
  private seconds = 0;

  start() {
    this.isPlaying = true;
    this.isSittingDown = true;
    this.seconds = 0;
  }

  stop() {
    this.isSittingDown = false;
  }

  update() {
    const change = FIXED_DELTA / SECONDS_TO_SIT_DOWN;
    const nextSeated = this.seated + (this.isSittingDown ? change : -change);
    this.seated = clamp(nextSeated, 0, 1);
    this.isPlaying = this.seated > 0;
    this.seconds += FIXED_DELTA;

    const breaths = this.seconds / SECONDS_PER_BREATH;
    const breathAngle = Math.sin(breaths * 2 * Math.PI) * BREATH_ANGLE;
    const angle = smoothstep(this.seated, 0, 1) * (SIT_ANGLE + breathAngle);
    const step = Math.sin(this.seated * Math.PI) * STEP_HEIGHT_IN_METERS;

    const [outerRight, innerRight, innerLeft, outerLeft] = tarsBody.columns;
    for (const column of [innerRight, innerLeft]) {
      column.pivotHeightShare = FEET_HEIGHT_SHARE;
      column.angle = -angle;
    }
    const feetToHinge = 2 * innerLeft.halfExtents.y * HINGE_HEIGHT_SHARE;
    for (const column of [outerRight, outerLeft]) {
      column.pivotHeightShare = HINGE_HEIGHT_SHARE;
      column.angle = angle;
      column.shift.y = step - feetToHinge * (1 - Math.cos(angle));
      column.shift.z = -feetToHinge * Math.sin(angle);
    }
  }
}

export const sitIdle = new SitIdle();
