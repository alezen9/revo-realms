import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { degToRad, smoothstep } = MathUtils;

const LENGTH_IN_SECONDS = 5;
const LIFT_IN_METERS = 1.7;
const LOOK_ANGLE = degToRad(52);

class PeriscopeIdle {
  isPlaying = false;
  private seconds = 0;

  start() {
    this.isPlaying = true;
    this.seconds = 0;
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    this.seconds += FIXED_DELTA;
    if (this.seconds > LENGTH_IN_SECONDS) return this.stop();

    const up = smoothstep(this.seconds, 0, 0.8);
    const lookLeft = smoothstep(this.seconds, 1, 1.7);
    const lookRight = smoothstep(this.seconds, 2.2, 3);
    const lookAhead = smoothstep(this.seconds, 3.5, 4.1);
    const down = smoothstep(this.seconds, 4.3, 5);

    const [, periscope] = tarsBody.columns;
    periscope.shift.y = (up - down) * LIFT_IN_METERS;
    periscope.spin = (lookLeft - 2 * lookRight + lookAhead) * LOOK_ANGLE;
  }
}

export const periscopeIdle = new PeriscopeIdle();
