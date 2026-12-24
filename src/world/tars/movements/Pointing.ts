import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { player } from "../../player/Player";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, randFloat, randInt, smoothstep } = MathUtils;

const RIGHT_ARM = 0;
const LEFT_ARM = 3;
const RAISED_ANGLE = -degToRad(90);
const POKE_IN_METERS = 0.8;
const SECONDS_TO_RAISE = 1.4;
const SECONDS_BEFORE_POKES = 1;
const SECONDS_AFTER_POKES = 2;

class Pointing {
  isPlaying = false;
  private arm = RIGHT_ARM;
  private isRaising = false;
  private raised = 0;
  private secondsRaised = 0;
  private liftInMeters = 0;
  private pokes = 0;
  private secondsPerPoke = 0;

  start() {
    const leftArm = tarsBody.columns[LEFT_ARM].collider.translation();
    const rightArm = tarsBody.columns[RIGHT_ARM].collider.translation();
    const metersToLeftArm = player.physicsPosition.distanceTo(leftArm);
    const metersToRightArm = player.physicsPosition.distanceTo(rightArm);
    const isPlayerOnLeft = metersToLeftArm < metersToRightArm;
    this.arm = isPlayerOnLeft ? RIGHT_ARM : LEFT_ARM;
    this.isPlaying = true;
    this.isRaising = true;
    this.secondsRaised = 0;
    this.liftInMeters = randFloat(0.25, 0.45);
    this.pokes = randInt(1, 3);
    this.secondsPerPoke = randFloat(0.65, 0.95);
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

    const secondsPoking = this.secondsRaised - SECONDS_BEFORE_POKES;
    const secondsOfPokes = this.pokes * this.secondsPerPoke;
    if (secondsPoking > secondsOfPokes + SECONDS_AFTER_POKES) this.stop();
    const pokes = clamp(secondsPoking / this.secondsPerPoke, 0, this.pokes);
    const poke = Math.sin(pokes * Math.PI) ** 2 * this.raised;

    const arm = tarsBody.columns[this.arm];
    arm.angle = smoothstep(this.raised, 0.15, 1) * RAISED_ANGLE;
    arm.shift.y = Math.sin(this.raised * Math.PI) * this.liftInMeters;
    arm.shift.z = poke * POKE_IN_METERS;
  }
}

export const pointing = new Pointing();
