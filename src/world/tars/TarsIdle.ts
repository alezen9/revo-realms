import { MathUtils, Quaternion, Vector3 } from "three";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { timeOfDay } from "../../engine/environment/TimeOfDay";
import { weatherState } from "../../engine/environment/weatherState";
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

const INNER_COLUMNS = [1, 2];
const OUTER_COLUMNS = [0, 3];
const HINGE_AXIS = Object.freeze(new Vector3(1, 0, 0));
const HINGE_HEIGHT = 0.88;
const SECONDS_TO_CHANGE_POSE = 1.2;

const ROOF_ANGLE_IN_RADIANS = MathUtils.degToRad(84);
const ROOF_HOP_IN_METERS = 1.5;

const SIT_ANGLE_IN_RADIANS = MathUtils.degToRad(40);
const SIT_STEP_HEIGHT_IN_METERS = 0.6;
const BREATH_ANGLE_IN_RADIANS = MathUtils.degToRad(1.2);
const SECONDS_PER_BREATH = 3.5;

const STRONG_WIND_IN_METERS_PER_SECOND = 6;
const SECONDS_PER_WINDMILL_TURN = 4;
const UPRIGHT = Object.freeze(new Quaternion());

const config = { secondsBetweenIdles: 10 };

type Pose = (columns: TarsColumn[], share: number, seconds: number) => void;

export class TarsIdle {
  isPlaying = false;
  private pose?: Pose;
  private poseShare = 0;
  private roundIndex = 0;
  private secondsStanding = 0;
  private secondsPlaying = 0;

  constructor(private readonly columns: TarsColumn[]) {}

  get isDue() {
    const isWaitOver = this.secondsStanding > config.secondsBetweenIdles;
    return isWaitOver && this.isPlayerResting;
  }

  get isPlayerResting() {
    const playerSpeed = player.physicsVelocity.length();
    return playerSpeed < PLAYER_REST_SPEED_IN_METERS_PER_SECOND;
  }

  start() {
    this.isPlaying = true;
    this.pose = pickPose();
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
    if (this.pose) this.updatePose(this.pose, delta, isPlayerNear);
    else this.updateRound(delta, isPlayerNear);
  }

  private updatePose(pose: Pose, delta: number, isPlayerNear: boolean) {
    const isPoseNeeded = isPlayerNear && pose === pickPose();
    const change = delta / SECONDS_TO_CHANGE_POSE;
    const nextShare = this.poseShare + (isPoseNeeded ? change : -change);
    this.poseShare = clamp(nextShare, 0, 1);
    if (this.poseShare === 1) this.secondsPlaying += delta;
    pose(this.columns, this.poseShare, this.secondsPlaying);
    this.isPlaying = this.poseShare > 0;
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

const makeRoof = (columns: TarsColumn[], share: number) => {
  const hop = Math.sin(share * Math.PI) * ROOF_HOP_IN_METERS;
  const angle = smoothstep(share, 0.25, 1) * ROOF_ANGLE_IN_RADIANS;
  for (const index of INNER_COLUMNS) {
    const { halfExtents, slide, twist } = columns[index];
    const centerToHinge = halfExtents.y * HINGE_HEIGHT;
    slide.y = centerToHinge * (1 - Math.cos(angle)) + hop;
    slide.z = centerToHinge * Math.sin(angle);
    twist.setFromAxisAngle(HINGE_AXIS, -angle);
  }
};

const sitDown = (columns: TarsColumn[], share: number, seconds: number) => {
  const breath = Math.sin((seconds / SECONDS_PER_BREATH) * 2 * Math.PI);
  const sitAngle = SIT_ANGLE_IN_RADIANS + breath * BREATH_ANGLE_IN_RADIANS;
  const angle = smoothstep(share, 0, 1) * sitAngle;
  const step = Math.sin(share * Math.PI) * SIT_STEP_HEIGHT_IN_METERS;
  const sine = Math.sin(angle);

  for (const index of INNER_COLUMNS) {
    const { halfExtents, slide, twist } = columns[index];
    slide.y = halfExtents.y * (Math.cos(angle) - 1) + halfExtents.z * sine;
    slide.z = -halfExtents.y * sine;
    twist.setFromAxisAngle(HINGE_AXIS, -angle);
  }
  for (const index of OUTER_COLUMNS) {
    const { halfExtents, slide, twist } = columns[index];
    const centerToHinge = halfExtents.y * HINGE_HEIGHT;
    slide.y =
      halfExtents.y * (Math.cos(angle) - 1) + halfExtents.z * sine + step;
    slide.z = -(halfExtents.y + 2 * centerToHinge) * sine;
    twist.setFromAxisAngle(HINGE_AXIS, angle);
  }
};

const turnWindmill = (
  columns: TarsColumn[],
  share: number,
  seconds: number,
) => {
  const rise = smoothstep(share, 0, 0.6);
  const open = smoothstep(share, 0.4, 1);
  const spinUp = seconds / (seconds + 1);
  const turns = (seconds * spinUp) / SECONDS_PER_WINDMILL_TURN;
  let angle = turns * 2 * Math.PI;
  for (const index of INNER_COLUMNS) {
    const { halfExtents, slide, twist } = columns[index];
    slide.y = rise * halfExtents.y * HINGE_HEIGHT;
    twist.setFromAxisAngle(HINGE_AXIS, angle).slerp(UPRIGHT, 1 - open);
    angle += Math.PI / 2;
  }
};

const pickPose = () => {
  if (weatherSystem.precipitation > 0) return makeRoof;
  if (timeOfDay.isNight) return sitDown;
  const windSpeed = weatherState.windVelocityXZ.length();
  if (windSpeed > STRONG_WIND_IN_METERS_PER_SECOND) return turnWindmill;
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
