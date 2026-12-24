import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/loop/FixedStep";
import { player } from "../../player/Player";
import { tarsBody } from "../TarsBody";

const { clamp, degToRad, randFloat, randInt, smoothstep } = MathUtils;

const LEFT_ARM_INDEX = 0;
const RIGHT_ARM_INDEX = 3;
const RAISED_SWING_IN_RADIANS = -degToRad(90);
const POKE_IN_METERS = 0.8;
const SECONDS_TO_RAISE = 1.4;
const SECONDS_BEFORE_POKES = 1;
const SECONDS_AFTER_POKES = 2;

class Pointing {
  isPlaying = false;
  private armIndex = LEFT_ARM_INDEX;
  private isRaising = false;
  private raisedFactor = 0;
  private secondsRaised = 0;
  private liftInMeters = 0;
  private pokes = 0;
  private secondsPerPoke = 0;

  start() {
    const leftArm = tarsBody.columns[LEFT_ARM_INDEX].collider.translation();
    const rightArm = tarsBody.columns[RIGHT_ARM_INDEX].collider.translation();
    const metersToLeftArm = player.physicsPosition.distanceTo(leftArm);
    const metersToRightArm = player.physicsPosition.distanceTo(rightArm);
    const isPlayerOnRight = metersToRightArm < metersToLeftArm;
    this.armIndex = isPlayerOnRight ? LEFT_ARM_INDEX : RIGHT_ARM_INDEX;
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
    const change =
      (this.isRaising ? 1 : -1) * (FIXED_DELTA_IN_SECONDS / SECONDS_TO_RAISE);
    this.raisedFactor = clamp(this.raisedFactor + change, 0, 1);
    this.isPlaying = this.raisedFactor > 0;
    if (this.raisedFactor === 1) this.secondsRaised += FIXED_DELTA_IN_SECONDS;

    const secondsPoking = this.secondsRaised - SECONDS_BEFORE_POKES;
    const secondsOfPokes = this.pokes * this.secondsPerPoke;
    if (secondsPoking > secondsOfPokes + SECONDS_AFTER_POKES) this.stop();
    const pokesDone = clamp(secondsPoking / this.secondsPerPoke, 0, this.pokes);
    const pokeFactor = Math.sin(pokesDone * Math.PI) ** 2 * this.raisedFactor;
    const swingFactor = smoothstep(this.raisedFactor, 0.15, 1);
    const liftFactor = Math.sin(this.raisedFactor * Math.PI);

    const arm = tarsBody.columns[this.armIndex];
    arm.swingInRadians = swingFactor * RAISED_SWING_IN_RADIANS;
    arm.shift.y = liftFactor * this.liftInMeters;
    arm.shift.z = pokeFactor * POKE_IN_METERS;
  }
}

export const pointing = new Pointing();
