import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, randFloat, randInt, smoothstep } = MathUtils;

const FAN = {
  swingsInDegrees: [-34, -11, 11, 34],
  liftsInMeters: [0, 0, 0, 0],
};
const TALL = { swingsInDegrees: [0, 0, 0, 0], liftsInMeters: [1.5, 0, 0, 1.5] };
const LEFT_LEG = {
  swingsInDegrees: [52, 0, 0, 0],
  liftsInMeters: [0, 0, 0, 0],
};
const RIGHT_LEG = {
  swingsInDegrees: [0, 0, 0, 52],
  liftsInMeters: [0, 0, 0, 0],
};
const POSES = [FAN, TALL, LEFT_LEG, RIGHT_LEG];
const SECONDS_TO_STRETCH = 1.3;
const SECONDS_PER_TREMBLE = 0.7;
const TREMBLE_FACTOR = 0.03;

class StretchIdle {
  isPlaying = false;
  private isStretching = false;
  private stretchFactor = 0;
  private posesLeft = 0;
  private poseIndex = 0;
  private poseSizeFactor = 1;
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
    const change =
      (this.isStretching ? 1 : -1) *
      (FIXED_DELTA_IN_SECONDS / SECONDS_TO_STRETCH);
    this.stretchFactor = clamp(this.stretchFactor + change, 0, 1);
    this.isPlaying = this.stretchFactor > 0 || this.posesLeft > 0;
    if (this.stretchFactor === 1) this.secondsHeld += FIXED_DELTA_IN_SECONDS;
    if (this.secondsHeld > this.secondsToHold) this.isStretching = false;

    const trembles = this.secondsHeld / SECONDS_PER_TREMBLE;
    const tremble = Math.sin(trembles * 2 * Math.PI) * TREMBLE_FACTOR;
    const easedStretchFactor = smoothstep(this.stretchFactor, 0, 1);
    const poseFactor = easedStretchFactor * (this.poseSizeFactor + tremble);

    const { swingsInDegrees, liftsInMeters } = POSES[this.poseIndex];
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const column = tarsBody.columns[index];
      column.swingInRadians = degToRad(swingsInDegrees[index]) * poseFactor;
      column.shift.y = liftsInMeters[index] * poseFactor;
    }
    if (this.stretchFactor === 0 && this.posesLeft > 0) this.startNextPose();
  }

  private startNextPose() {
    this.isStretching = true;
    this.posesLeft--;
    this.poseIndex = (this.poseIndex + 1) % POSES.length;
    this.poseSizeFactor = randFloat(0.75, 1);
    this.secondsHeld = 0;
    this.secondsToHold = randFloat(0.8, 1.6);
  }
}

export const stretchIdle = new StretchIdle();
