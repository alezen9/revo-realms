import { MathUtils } from "three";
import { weatherState } from "../../../engine/environment/weatherState";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, lerp, smoothstep } = MathUtils;

const SECONDS_TO_OPEN = 1.2;
const CENTER_HEIGHT_SHARE = 0.5;
const RISE_IN_METERS = 2.2;
const METERS_OF_WIND_PER_TURN = 24;
const FULL_TURN = 2 * Math.PI;
const BLADE_ANGLES = [0, FULL_TURN / 4];

class WindmillIdle {
  isPlaying = false;
  private isOpening = false;
  private open = 0;
  private angle = 0;
  private turnDirection = 1;

  start() {
    this.isPlaying = true;
    this.isOpening = true;
    this.angle = 0;
    this.turnDirection = Math.random() < 0.5 ? 1 : -1;
  }

  stop() {
    this.isOpening = false;
  }

  update() {
    const change = FIXED_DELTA / SECONDS_TO_OPEN;
    this.open = clamp(this.open + (this.isOpening ? change : -change), 0, 1);
    this.isPlaying = this.open > 0;
    const metersOfWind = weatherState.windVelocityXZ.length() * FIXED_DELTA;
    const turnChange = (metersOfWind / METERS_OF_WIND_PER_TURN) * FULL_TURN;
    if (this.isOpening)
      this.angle += this.open * this.turnDirection * turnChange;

    const [, innerRight, innerLeft] = tarsBody.columns;
    const blades = [innerRight, innerLeft];
    for (let index = 0; index < blades.length; index++) {
      const angle = this.angle + BLADE_ANGLES[index];
      const uprightAngle = Math.round(angle / FULL_TURN) * FULL_TURN;
      const spread = smoothstep(this.open, 0.4, 1);
      blades[index].pivotHeightShare = CENTER_HEIGHT_SHARE;
      blades[index].angle = lerp(uprightAngle, angle, spread);
      blades[index].shift.y = smoothstep(this.open, 0, 0.6) * RISE_IN_METERS;
    }
  }
}

export const windmillIdle = new WindmillIdle();
