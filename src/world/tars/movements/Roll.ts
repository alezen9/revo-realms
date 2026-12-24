import { MathUtils } from "three";
import type { DebugFolder } from "../../../engine/debug/DebugPanel";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { PIVOT_HEIGHT_SHARES, tarsBody } from "../TarsBody";

const COLUMN_DELAYS_IN_TURNS = [0, 1 / 6, 1 / 3, 0];
const LONGEST_DELAY_IN_TURNS = 1 / 3;

const config = { turnsPerSecond: 1.6 };

class Roll {
  isPlaying = false;
  private turns = 0;
  private lastTurn = Infinity;

  start() {
    this.isPlaying = true;
    this.turns = 0;
    this.lastTurn = Infinity;
  }

  stop() {
    const nextWholeTurn = Math.ceil(this.turns) + 1;
    this.lastTurn = Math.min(this.lastTurn, nextWholeTurn);
  }

  update() {
    const turnsPerSecond = config.turnsPerSecond * tarsBody.pace;
    this.turns += turnsPerSecond * FIXED_DELTA;
    this.isPlaying = this.turns < this.lastTurn + LONGEST_DELAY_IN_TURNS;

    const hasLastColumnStarted = this.turns > LONGEST_DELAY_IN_TURNS;
    const areAllTurning = hasLastColumnStarted && this.turns < this.lastTurn;
    const metersPerTurn = 2 * Math.PI * tarsBody.columns[0].halfExtents.y;
    tarsBody.targetSpeed = areAllTurning ? turnsPerSecond * metersPerTurn : 0;
    tarsBody.isBraking = this.lastTurn < Infinity;
    if (tarsBody.isFacingTarget) tarsBody.turnTowardsTarget();

    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      const columnTurns = this.turns - COLUMN_DELAYS_IN_TURNS[index];
      const clampedTurns = MathUtils.clamp(columnTurns, 0, this.lastTurn);
      column.pivotHeightShare = PIVOT_HEIGHT_SHARES.center;
      column.angle = clampedTurns * 2 * Math.PI;
    }
  }

  debug(folder: DebugFolder) {
    folder.addBinding(config, "turnsPerSecond", {
      label: "Wheel turns per second",
      min: 0.5,
      max: 3,
    });
  }
}

export const roll = new Roll();
