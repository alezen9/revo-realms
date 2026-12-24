import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { degToRad, randFloat, randInt, smoothstep } = MathUtils;

const NO_MOVE = {
  bounces: 1,
  liftInMeters: 0,
  pushInMeters: 0,
  swingInDegrees: 0,
  twistInDegrees: 0,
};
const RISE = { ...NO_MOVE, liftInMeters: 1.3 };
const TAP = { ...NO_MOVE, liftInMeters: 0.3, bounces: 4 };
const PUSH = { ...NO_MOVE, pushInMeters: 0.8 };
const SWING = { ...NO_MOVE, swingInDegrees: 15 };
const TWIST = { ...NO_MOVE, liftInMeters: 0.9, twistInDegrees: 25 };
const MOVES = [RISE, TAP, PUSH, SWING, TWIST];
const COLUMN_GROUPS = [[0], [1], [2], [3], [0, 1], [1, 2], [2, 3], [0, 3]];

class SmallMovesIdle {
  isPlaying = false;
  private movesLeft = 0;
  private move = NO_MOVE;
  private columnGroup = COLUMN_GROUPS[0];
  private sizeFactor = 0;
  private direction = 1;
  private seconds = 0;
  private secondsToMove = 0;

  start() {
    this.isPlaying = true;
    this.movesLeft = randInt(2, 4);
    this.startNextMove();
  }

  stop() {
    this.movesLeft = 0;
  }

  update() {
    this.seconds += FIXED_DELTA_IN_SECONDS;
    const progress = smoothstep(this.seconds, 0, this.secondsToMove);
    const bounce = Math.abs(Math.sin(progress * this.move.bounces * Math.PI));
    const sway = Math.sin(progress * 2 * Math.PI);
    const bounceFactor = bounce * this.sizeFactor;
    const swayFactor = sway * this.sizeFactor * this.direction;

    for (const index of this.columnGroup) {
      const column = tarsBody.columns[index];
      column.shift.y = bounceFactor * this.move.liftInMeters;
      column.shift.z = bounceFactor * this.move.pushInMeters * this.direction;
      column.swingInRadians = swayFactor * degToRad(this.move.swingInDegrees);
      column.twistInRadians = swayFactor * degToRad(this.move.twistInDegrees);
    }

    if (this.seconds < this.secondsToMove) return;
    if (this.movesLeft > 0) this.startNextMove();
    else this.isPlaying = false;
  }

  private startNextMove() {
    this.movesLeft--;
    this.move = MOVES[randInt(0, MOVES.length - 1)];
    this.columnGroup = COLUMN_GROUPS[randInt(0, COLUMN_GROUPS.length - 1)];
    this.sizeFactor = randFloat(0.5, 1);
    this.direction = Math.random() < 0.5 ? 1 : -1;
    this.seconds = 0;
    this.secondsToMove = randFloat(1.3, 2);
  }
}

export const smallMovesIdle = new SmallMovesIdle();
