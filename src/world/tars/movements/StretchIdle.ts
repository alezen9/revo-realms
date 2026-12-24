import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, randFloat, randInt, smoothstep } = MathUtils;

const FAN = { degrees: [-34, -11, 11, 34], liftsInMeters: [0, 0, 0, 0] };
const TALL = { degrees: [0, 0, 0, 0], liftsInMeters: [1.5, 0, 0, 1.5] };
const RIGHT_LEG = { degrees: [52, 0, 0, 0], liftsInMeters: [0, 0, 0, 0] };
const LEFT_LEG = { degrees: [0, 0, 0, 52], liftsInMeters: [0, 0, 0, 0] };
const POSES = [FAN, TALL, RIGHT_LEG, LEFT_LEG];
const SECONDS_TO_STRETCH = 1.3;
const SECONDS_PER_TREMBLE = 0.7;
const TREMBLE_SHARE = 0.03;

class StretchIdle {
  isPlaying = false;
  private isStretching = false;
  private stretched = 0;
  private posesLeft = 0;
  private poseIndex = 0;
  private poseSize = 1;
  private secondsHeld = 0;
  private secondsToHold = 0;

  start() {
    this.isPlaying = true;
    this.posesLeft = randInt(2, 3);
    this.poseIndex = randInt(0, POSES.length - 1);
    this.startNextPose();
  }

  stop() {
    this.isStretching = false;
    this.posesLeft = 0;
  }

  update() {
    const change = FIXED_DELTA / SECONDS_TO_STRETCH;
    const nextStretched =
      this.stretched + (this.isStretching ? change : -change);
    this.stretched = clamp(nextStretched, 0, 1);
    this.isPlaying = this.stretched > 0 || this.posesLeft > 0;
    if (this.stretched === 1) this.secondsHeld += FIXED_DELTA;
    if (this.secondsHeld > this.secondsToHold) this.isStretching = false;

    const trembles = this.secondsHeld / SECONDS_PER_TREMBLE;
    const tremble = Math.sin(trembles * 2 * Math.PI) * TREMBLE_SHARE;
    const share = smoothstep(this.stretched, 0, 1) * (this.poseSize + tremble);

    const { degrees, liftsInMeters } = POSES[this.poseIndex];
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      column.angle = degToRad(degrees[index]) * share;
      column.shift.y = liftsInMeters[index] * share;
    }
    if (this.stretched === 0 && this.posesLeft > 0) this.startNextPose();
  }

  private startNextPose() {
    this.isStretching = true;
    this.posesLeft--;
    this.poseIndex = (this.poseIndex + 1) % POSES.length;
    this.poseSize = randFloat(0.75, 1);
    this.secondsHeld = 0;
    this.secondsToHold = randFloat(0.8, 1.6);
  }
}

export const stretchIdle = new StretchIdle();
