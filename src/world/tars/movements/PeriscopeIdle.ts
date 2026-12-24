import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { degToRad, randFloat, randInt, smoothstep } = MathUtils;

const LENGTH_IN_SECONDS = 5;

class PeriscopeIdle {
  isPlaying = false;
  private seconds = 0;
  private paceFactor = 1;
  private columnIndex = 0;
  private liftInMeters = 0;
  private lookInRadians = 0;

  start() {
    const firstSide = Math.random() < 0.5 ? 1 : -1;
    this.isPlaying = true;
    this.seconds = 0;
    this.paceFactor = randFloat(0.8, 1.2);
    this.columnIndex = randInt(0, 3);
    this.liftInMeters = randFloat(1.3, 1.9);
    this.lookInRadians = firstSide * degToRad(randFloat(40, 65));
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    this.seconds += this.paceFactor * FIXED_DELTA_IN_SECONDS;
    if (this.seconds > LENGTH_IN_SECONDS) return this.stop();

    const goUpFactor = smoothstep(this.seconds, 0, 0.8);
    const lookAsideFactor = smoothstep(this.seconds, 1, 1.7);
    const lookAcrossFactor = smoothstep(this.seconds, 2.2, 3);
    const lookAheadFactor = smoothstep(this.seconds, 3.5, 4.1);
    const goDownFactor = smoothstep(this.seconds, 4.3, 5);
    const liftFactor = goUpFactor - goDownFactor;
    const lookFactor = lookAsideFactor - 2 * lookAcrossFactor + lookAheadFactor;

    const periscope = tarsBody.columns[this.columnIndex];
    periscope.shift.y = liftFactor * this.liftInMeters;
    periscope.twistInRadians = lookFactor * this.lookInRadians;
  }
}

export const periscopeIdle = new PeriscopeIdle();
