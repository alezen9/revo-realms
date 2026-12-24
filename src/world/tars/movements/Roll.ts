import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const { clamp, damp } = MathUtils;

const TURNS_PER_SECOND = 1.6;
const TURN_SPEED_IN_RADIANS_PER_SECOND = 2;
const COLUMN_DELAYS_IN_TURNS = [0, 1 / 6, 1 / 3, 0];
const SLOWEST_PACE_FACTOR = 0.3;
const PACE_DAMPING_IN_INVERSE_SECONDS = 2;
const SPEED_DAMPING_IN_INVERSE_SECONDS = 6;
const LONGEST_DELAY_IN_TURNS = Math.max(...COLUMN_DELAYS_IN_TURNS);

class Roll {
  isPlaying = false;
  private turns = 0;
  private turnsUntilStop = Infinity;
  private paceFactor = SLOWEST_PACE_FACTOR;
  private speedInMetersPerSecond = 0;

  start() {
    this.isPlaying = true;
    this.turns = 0;
    this.paceFactor = SLOWEST_PACE_FACTOR;
    this.speedInMetersPerSecond = 0;
    this.turnsUntilStop = Infinity;
  }

  stop() {
    const turnsUntilUpright = Math.ceil(this.turns) + 1;
    this.turnsUntilStop = Math.min(this.turnsUntilStop, turnsUntilUpright);
  }

  update() {
    const isStopping = this.turnsUntilStop < Infinity;
    this.paceFactor = damp(
      this.paceFactor,
      isStopping ? SLOWEST_PACE_FACTOR : 1,
      PACE_DAMPING_IN_INVERSE_SECONDS,
      FIXED_DELTA_IN_SECONDS,
    );
    const turnsPerSecond = TURNS_PER_SECOND * this.paceFactor;
    this.turns += turnsPerSecond * FIXED_DELTA_IN_SECONDS;
    this.isPlaying = this.turns < this.turnsUntilStop + LONGEST_DELAY_IN_TURNS;

    const hasLastColumnStarted = this.turns > LONGEST_DELAY_IN_TURNS;
    const isFirstColumnTurning = this.turns < this.turnsUntilStop;
    const isWheel = hasLastColumnStarted && isFirstColumnTurning;
    const metersPerTurn = 2 * Math.PI * tarsBody.columns[0].halfExtents.y;
    this.speedInMetersPerSecond = damp(
      this.speedInMetersPerSecond,
      isWheel ? turnsPerSecond * metersPerTurn : 0,
      SPEED_DAMPING_IN_INVERSE_SECONDS,
      FIXED_DELTA_IN_SECONDS,
    );
    tarsBody.moveForward(this.speedInMetersPerSecond * FIXED_DELTA_IN_SECONDS);
    if (tarsBody.isFacingTarget) {
      const largestTurn =
        TURN_SPEED_IN_RADIANS_PER_SECOND * FIXED_DELTA_IN_SECONDS;
      const { radiansToTarget } = tarsBody;
      tarsBody.turnBy(clamp(radiansToTarget, -largestTurn, largestTurn));
    }

    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const turns = this.turns - COLUMN_DELAYS_IN_TURNS[index];
      const columnTurns = clamp(turns, 0, this.turnsUntilStop);
      column.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.center;
      column.swingInRadians = columnTurns * 2 * Math.PI;
    }
  }
}

export const roll = new Roll();
