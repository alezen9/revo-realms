import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_FACTORS, tarsBody } from "../TarsBody";

const TURNS_PER_SECOND = 1.6;
const COLUMN_DELAYS_IN_TURNS = [0, 1 / 6, 1 / 3, 0];
const LONGEST_DELAY_IN_TURNS = Math.max(...COLUMN_DELAYS_IN_TURNS);

class Roll {
  isPlaying = false;
  private turns = 0;
  private turnsUntilStop = Infinity;

  start() {
    this.isPlaying = true;
    this.turns = 0;
    this.turnsUntilStop = Infinity;
  }

  stop() {
    const turnsUntilUpright = Math.ceil(this.turns) + 1;
    this.turnsUntilStop = Math.min(this.turnsUntilStop, turnsUntilUpright);
  }

  update() {
    const turnsPerSecond = TURNS_PER_SECOND * tarsBody.paceFactor;
    this.turns += turnsPerSecond * FIXED_DELTA;
    this.isPlaying = this.turns < this.turnsUntilStop + LONGEST_DELAY_IN_TURNS;

    const hasLastColumnStarted = this.turns > LONGEST_DELAY_IN_TURNS;
    const isFirstColumnTurning = this.turns < this.turnsUntilStop;
    const isWheel = hasLastColumnStarted && isFirstColumnTurning;
    const metersPerTurn = 2 * Math.PI * tarsBody.columns[0].halfExtents.y;
    tarsBody.targetSpeedInMetersPerSecond = isWheel
      ? turnsPerSecond * metersPerTurn
      : 0;
    tarsBody.shouldSlowDown = this.turnsUntilStop < Infinity;
    if (tarsBody.isFacingTarget) tarsBody.turnTowardsTarget();

    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const turns = this.turns - COLUMN_DELAYS_IN_TURNS[index];
      const columnTurns = MathUtils.clamp(turns, 0, this.turnsUntilStop);
      column.pivotHeightFactor = PIVOT_HEIGHT_FACTORS.center;
      column.swingInRadians = columnTurns * 2 * Math.PI;
    }
  }
}

export const roll = new Roll();
