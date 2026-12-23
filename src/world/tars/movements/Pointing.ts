import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { player } from "../../player/Player";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, smoothstep } = MathUtils;

const RIGHT_ARM = 0;
const LEFT_ARM = 3;
const RAISED_ANGLE = -degToRad(90);
const LIFT_IN_METERS = 0.4;
const POKE_IN_METERS = 0.8;
const POKES = 2;
const SECONDS_PER_POKE = 0.8;
const SECONDS_TO_RAISE = 1.4;
const SECONDS_BEFORE_POKES = 1;
const SECONDS_BEFORE_LOWERING = 4.6;

class Pointing {
  isPlaying = false;
  private arm = RIGHT_ARM;
  private isRaising = false;
  private raised = 0;
  private secondsRaised = 0;

  start() {
    const { physicsPosition } = player;
    const leftArm = tarsBody.columns[LEFT_ARM].body.translation();
    const rightArm = tarsBody.columns[RIGHT_ARM].body.translation();
    const isPlayerOnLeft =
      physicsPosition.distanceTo(leftArm) <
      physicsPosition.distanceTo(rightArm);
    this.arm = isPlayerOnLeft ? RIGHT_ARM : LEFT_ARM;
    this.isPlaying = true;
    this.isRaising = true;
    this.secondsRaised = 0;
  }

  stop() {
    this.isRaising = false;
  }

  update() {
    const change = FIXED_DELTA / SECONDS_TO_RAISE;
    const nextRaised = this.raised + (this.isRaising ? change : -change);
    this.raised = clamp(nextRaised, 0, 1);
    this.isPlaying = this.raised > 0;
    if (this.raised === 1) this.secondsRaised += FIXED_DELTA;
    if (this.secondsRaised > SECONDS_BEFORE_LOWERING) this.stop();

    const secondsPoking = this.secondsRaised - SECONDS_BEFORE_POKES;
    const pokes = clamp(secondsPoking / SECONDS_PER_POKE, 0, POKES);
    const poke = Math.sin(pokes * Math.PI) ** 2 * this.raised;

    const arm = tarsBody.columns[this.arm];
    arm.angle = smoothstep(this.raised, 0.15, 1) * RAISED_ANGLE;
    arm.shift.y = Math.sin(this.raised * Math.PI) * LIFT_IN_METERS;
    arm.shift.z = poke * POKE_IN_METERS;
  }
}

export const pointing = new Pointing();
