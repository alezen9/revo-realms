import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { degToRad, randFloat, randInt, smoothstep } = MathUtils;

const LENGTH_IN_SECONDS = 5;

class PeriscopeIdle {
  isPlaying = false;
  private seconds = 0;
  private pace = 1;
  private columnIndex = 0;
  private liftInMeters = 0;
  private lookAngle = 0;

  start() {
    const firstSide = Math.random() < 0.5 ? 1 : -1;
    this.isPlaying = true;
    this.seconds = 0;
    this.pace = randFloat(0.8, 1.2);
    this.columnIndex = randInt(0, 3);
    this.liftInMeters = randFloat(1.3, 1.9);
    this.lookAngle = firstSide * degToRad(randFloat(40, 65));
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    this.seconds += this.pace * FIXED_DELTA;
    if (this.seconds > LENGTH_IN_SECONDS) return this.stop();

    const up = smoothstep(this.seconds, 0, 0.8);
    const lookAside = smoothstep(this.seconds, 1, 1.7);
    const lookAcross = smoothstep(this.seconds, 2.2, 3);
    const lookAhead = smoothstep(this.seconds, 3.5, 4.1);
    const down = smoothstep(this.seconds, 4.3, 5);

    const periscope = tarsBody.columns[this.columnIndex];
    periscope.shift.y = (up - down) * this.liftInMeters;
    periscope.spin = (lookAside - 2 * lookAcross + lookAhead) * this.lookAngle;
  }
}

export const periscopeIdle = new PeriscopeIdle();
