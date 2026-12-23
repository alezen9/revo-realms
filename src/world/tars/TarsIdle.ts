import { MathUtils, Vector3 } from "three";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { UP } from "../axes";
import { player } from "../player/Player";
import { weatherSystem } from "../weather/WeatherSystem";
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

const ROOF_COLUMNS = [1, 2];
const ROOF_HINGE_AXIS = Object.freeze(new Vector3(1, 0, 0));
const ROOF_HINGE_HEIGHT = 0.88;
const ROOF_ANGLE_IN_RADIANS = MathUtils.degToRad(84);
const ROOF_HOP_IN_METERS = 1.5;
const SECONDS_TO_RAISE_ROOF = 1.2;

const config = { secondsBetweenIdles: 10 };

export class TarsIdle {
  isPlaying = false;
  private isMakingRoof = false;
  private roundIndex = 0;
  private secondsStanding = 0;
  private secondsPlaying = 0;

  constructor(private readonly columns: TarsColumn[]) {}

  get isDue() {
    const isWaitOver = this.secondsStanding > config.secondsBetweenIdles;
    return isWaitOver && this.isPlayerResting;
  }

  private get isPlayerResting() {
    const playerSpeed = player.physicsVelocity.length();
    return playerSpeed < PLAYER_REST_SPEED_IN_METERS_PER_SECOND;
  }

  start() {
    this.isPlaying = true;
    this.isMakingRoof = weatherSystem.precipitation > 0;
    this.secondsStanding = 0;
    this.secondsPlaying = 0;
  }

  update(delta: number, isPlayerNear: boolean) {
    if (!this.isPlaying) {
      this.secondsStanding = this.isPlayerResting
        ? this.secondsStanding + delta
        : 0;
      return;
    }
    if (this.isMakingRoof) this.updateRoof(delta, isPlayerNear);
    else this.updateRound(delta, isPlayerNear);
  }

  private updateRoof(delta: number, isPlayerNear: boolean) {
    const isRoofNeeded = weatherSystem.precipitation > 0 && isPlayerNear;
    this.secondsPlaying = clamp(
      this.secondsPlaying + (isRoofNeeded ? delta : -delta),
      0,
      SECONDS_TO_RAISE_ROOF,
    );
    raiseRoof(this.columns, this.secondsPlaying);
    this.isPlaying = this.secondsPlaying > 0;
  }

  private updateRound(delta: number, isPlayerNear: boolean) {
    const { play, lengthInSeconds } = ROUND[this.roundIndex];
    this.secondsPlaying += isPlayerNear ? delta : delta * HURRY_PACE;
    play(this.columns, Math.min(this.secondsPlaying, lengthInSeconds));
    if (this.secondsPlaying < lengthInSeconds) return;
    this.isPlaying = false;
    this.roundIndex = (this.roundIndex + 1) % ROUND.length;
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

const raiseRoof = (columns: TarsColumn[], seconds: number) => {
  const progress = seconds / SECONDS_TO_RAISE_ROOF;
  const hop = Math.sin(progress * Math.PI) * ROOF_HOP_IN_METERS;
  const angle = smoothstep(progress, 0.25, 1) * ROOF_ANGLE_IN_RADIANS;
  for (const index of ROOF_COLUMNS) {
    const { halfExtents, slide, twist } = columns[index];
    const centerToHinge = halfExtents.y * ROOF_HINGE_HEIGHT;
    slide.y = centerToHinge * (1 - Math.cos(angle)) + hop;
    slide.z = centerToHinge * Math.sin(angle);
    twist.setFromAxisAngle(ROOF_HINGE_AXIS, -angle);
  }
};

const ROUND = [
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
