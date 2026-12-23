import { MathUtils } from "three";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { UP } from "../axes";
import { player } from "../player/Player";
import type { TarsColumn } from "./TarsMovement";

const { lerp, clamp, smoothstep } = MathUtils;

const PLAYER_REST_SPEED_IN_METERS_PER_SECOND = 1;
const HURRY_PACE = 4;

const DRUM_ROLLS = 3;
const SECONDS_PER_DRUM_ROLL = 1.1;
const SECONDS_PER_FINGER = 0.32;
const FINGER_LIFT_IN_METERS = 0.4;

const SECONDS_PER_CUP_SWAP = 0.6;
const CUP_STEP_ASIDE_IN_METERS = 0.42;
const CUP_PLACES = [
  [0, 1, 2, 3],
  [1, 0, 2, 3],
  [1, 0, 3, 2],
  [2, 0, 3, 1],
  [1, 0, 3, 2],
  [1, 0, 2, 3],
  [0, 1, 2, 3],
];

const PERISCOPE_COLUMN = 1;
const PERISCOPE_LIFT_IN_METERS = 1.7;
const PERISCOPE_TURN_IN_RADIANS = 0.9;

const config = { secondsBetweenIdles: 10 };

export class TarsIdle {
  private idleIndex = 0;
  private secondsStanding = 0;

  constructor(private readonly columns: TarsColumn[]) {}

  get isPlaying() {
    return this.secondsStanding > config.secondsBetweenIdles;
  }

  update(delta: number, hasToWalk: boolean) {
    const playerSpeed = player.physicsVelocity.length();
    const isPlayerMoving = playerSpeed > PLAYER_REST_SPEED_IN_METERS_PER_SECOND;
    const isBusy = isPlayerMoving || hasToWalk;
    if (isBusy && !this.isPlaying) {
      this.secondsStanding = 0;
      return;
    }

    this.secondsStanding += hasToWalk ? delta * HURRY_PACE : delta;
    const secondsPlaying = this.secondsStanding - config.secondsBetweenIdles;
    const { play, lengthInSeconds } = IDLES[this.idleIndex];
    play(this.columns, clamp(secondsPlaying, 0, lengthInSeconds));
    if (secondsPlaying < lengthInSeconds) return;
    this.secondsStanding = 0;
    this.idleIndex = (this.idleIndex + 1) % IDLES.length;
  }

  debug(folder: DebugFolder) {
    folder.addBinding(config, "secondsBetweenIdles", {
      label: "Seconds between idles",
      min: 1,
      max: 60,
    });
  }
}

const drumFingers = (columns: TarsColumn[], seconds: number) => {
  const rollSeconds = seconds % SECONDS_PER_DRUM_ROLL;
  for (let index = 0; index < columns.length; index++) {
    const start = (index * SECONDS_PER_FINGER) / 2;
    const progress = clamp((rollSeconds - start) / SECONDS_PER_FINGER, 0, 1);
    columns[index].slide.y =
      Math.sin(progress * Math.PI) * FINGER_LIFT_IN_METERS;
  }
};

const playCupGame = (columns: TarsColumn[], seconds: number) => {
  const swaps = seconds / SECONDS_PER_CUP_SWAP;
  const swap = Math.min(Math.floor(swaps), CUP_PLACES.length - 2);
  const progress = swaps - swap;
  const stepOut = smoothstep(progress, 0, 0.35);
  const stepIn = smoothstep(progress, 0.65, 1);
  const across = smoothstep(progress, 0.25, 0.75);

  for (let index = 0; index < columns.length; index++) {
    const { slide, sideOffset } = columns[index];
    const from = columns[CUP_PLACES[swap][index]].sideOffset;
    const to = columns[CUP_PLACES[swap + 1][index]].sideOffset;
    slide.x = lerp(from, to, across) - sideOffset;
    slide.z =
      Math.sign(to - from) * (stepOut - stepIn) * CUP_STEP_ASIDE_IN_METERS;
  }
};

const lookAround = (columns: TarsColumn[], seconds: number) => {
  const { slide, twist } = columns[PERISCOPE_COLUMN];
  const up = smoothstep(seconds, 0, 0.8);
  const left = smoothstep(seconds, 1, 1.7);
  const right = smoothstep(seconds, 2.2, 3);
  const back = smoothstep(seconds, 3.5, 4.1);
  const down = smoothstep(seconds, 4.3, 5);
  const turn = left - 2 * right + back;
  slide.y = (up - down) * PERISCOPE_LIFT_IN_METERS;
  twist.setFromAxisAngle(UP, turn * PERISCOPE_TURN_IN_RADIANS);
};

const IDLES = [
  {
    play: drumFingers,
    lengthInSeconds: DRUM_ROLLS * SECONDS_PER_DRUM_ROLL,
  },
  {
    play: playCupGame,
    lengthInSeconds: (CUP_PLACES.length - 1) * SECONDS_PER_CUP_SWAP,
  },
  { play: lookAround, lengthInSeconds: 5 },
];
