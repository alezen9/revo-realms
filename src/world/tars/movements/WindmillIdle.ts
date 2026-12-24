import { MathUtils } from "three";
import { weatherState } from "../../../engine/environment/weatherState";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { clamp, lerp, smoothstep } = MathUtils;

const SECONDS_TO_OPEN = 1.2;
const LIFT_IN_METERS = 2.2;
const METERS_OF_WIND_PER_TURN = 24;
const BLADE_OFFSETS_IN_TURNS = [0, 1 / 4];

class WindmillIdle {
  isPlaying = false;
  private isOpening = false;
  private openFactor = 0;
  private turns = 0;
  private turnDirection = 1;

  start() {
    this.isPlaying = true;
    this.isOpening = true;
    this.turns = 0;
    this.turnDirection = Math.random() < 0.5 ? 1 : -1;
  }

  stop() {
    this.isOpening = false;
  }

  update() {
    const change =
      (this.isOpening ? 1 : -1) * (FIXED_DELTA_IN_SECONDS / SECONDS_TO_OPEN);
    this.openFactor = clamp(this.openFactor + change, 0, 1);
    this.isPlaying = this.openFactor > 0;

    const metersOfWind =
      weatherState.windVelocityXZ.length() * FIXED_DELTA_IN_SECONDS;
    const windTurns = metersOfWind / METERS_OF_WIND_PER_TURN;
    if (this.isOpening)
      this.turns += windTurns * this.openFactor * this.turnDirection;

    const liftFactor = smoothstep(this.openFactor, 0, 0.6);
    const spreadFactor = smoothstep(this.openFactor, 0.4, 1);
    const [, innerLeft, innerRight] = tarsBody.columns;
    const blades = [innerLeft, innerRight];
    for (let index = 0; index < blades.length; index++) {
      const blade = blades[index];
      const openTurns = this.turns + BLADE_OFFSETS_IN_TURNS[index];
      const uprightTurns = Math.round(openTurns);
      const bladeTurns = lerp(uprightTurns, openTurns, spreadFactor);
      blade.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.center;
      blade.swingInRadians = bladeTurns * 2 * Math.PI;
      blade.shift.y = liftFactor * LIFT_IN_METERS;
    }
  }
}

export const windmillIdle = new WindmillIdle();
