import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { degToRad, randFloat, randInt, smoothstep } = MathUtils;

const STILL = {
  bounces: 1,
  liftInMeters: 0,
  pushInMeters: 0,
  swingDegrees: 0,
  twistDegrees: 0,
};
const RISE = { ...STILL, liftInMeters: 1.3 };
const TAP = { ...STILL, liftInMeters: 0.3, bounces: 4 };
const PUSH = { ...STILL, pushInMeters: 0.8 };
const SWING = { ...STILL, swingDegrees: 15 };
const TWIST = { ...STILL, liftInMeters: 0.9, twistDegrees: 25 };
const MOVES = [RISE, TAP, PUSH, SWING, TWIST];
const COLUMN_GROUPS = [[0], [1], [2], [3], [0, 1], [1, 2], [2, 3], [0, 3]];

class SmallMovesIdle {
  isPlaying = false;
  private seconds = 0;
  private movesLeft = 0;
  private move = STILL;
  private columnGroup = COLUMN_GROUPS[0];
  private size = 0;
  private direction = 1;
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
    this.seconds += FIXED_DELTA;
    const progress = smoothstep(this.seconds, 0, this.secondsToMove);
    const bounces = progress * this.move.bounces;
    const bounce = Math.abs(Math.sin(bounces * Math.PI)) * this.size;
    const sway = Math.sin(progress * 2 * Math.PI) * this.size * this.direction;

    const { liftInMeters, pushInMeters, swingDegrees, twistDegrees } =
      this.move;
    for (const index of this.columnGroup) {
      const column = tarsBody.columns[index];
      column.shift.y = bounce * liftInMeters;
      column.shift.z = bounce * pushInMeters * this.direction;
      column.angle = sway * degToRad(swingDegrees);
      column.spin = sway * degToRad(twistDegrees);
    }

    if (this.seconds < this.secondsToMove) return;
    if (this.movesLeft > 0) this.startNextMove();
    else this.isPlaying = false;
  }

  private startNextMove() {
    this.movesLeft--;
    this.seconds = 0;
    this.move = MOVES[randInt(0, MOVES.length - 1)];
    this.columnGroup = COLUMN_GROUPS[randInt(0, COLUMN_GROUPS.length - 1)];
    this.size = randFloat(0.5, 1);
    this.direction = Math.random() < 0.5 ? 1 : -1;
    this.secondsToMove = randFloat(1.3, 2);
  }
}

export const smallMovesIdle = new SmallMovesIdle();
