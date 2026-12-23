import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const LENGTH_IN_SECONDS = 3.3;
const SECONDS_PER_ROLL = 1.1;
const SECONDS_PER_FINGER = 0.32;
const SECONDS_BETWEEN_FINGERS = 0.16;
const LIFT_IN_METERS = 0.4;

class DrumIdle {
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

    const { columns } = tarsBody;
    const rollSeconds = this.seconds % SECONDS_PER_ROLL;
    for (let index = 0; index < columns.length; index++) {
      const fingerSeconds = rollSeconds - index * SECONDS_BETWEEN_FINGERS;
      const progress = MathUtils.clamp(
        fingerSeconds / SECONDS_PER_FINGER,
        0,
        1,
      );
      columns[index].shift.y = Math.sin(progress * Math.PI) * LIFT_IN_METERS;
    }
  }
}

export const drumIdle = new DrumIdle();
