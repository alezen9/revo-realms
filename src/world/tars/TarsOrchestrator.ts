import { Vector3 } from "three";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { timeOfDay } from "../../engine/environment/TimeOfDay";
import { weatherState } from "../../engine/environment/weatherState";
import { eventBus } from "../../engine/events/EventBus";
import { FIXED_DELTA } from "../../engine/loop/FixedStep";
import { guidingWind } from "../guidingWind/GuidingWind";
import type { DragonBalls } from "../landmarks/DragonBalls";
import { player } from "../player/Player";
import { weatherSystem } from "../weather/WeatherSystem";
import { cupGameIdle } from "./movements/CupGameIdle";
import { drumIdle } from "./movements/DrumIdle";
import { getUp } from "./movements/GetUp";
import { letThrough } from "./movements/LetThrough";
import { periscopeIdle } from "./movements/PeriscopeIdle";
import { pointing } from "./movements/Pointing";
import { roll } from "./movements/Roll";
import { rollFlat } from "./movements/RollFlat";
import { roofIdle } from "./movements/RoofIdle";
import { sitIdle } from "./movements/SitIdle";
import { smallMovesIdle } from "./movements/SmallMovesIdle";
import { stand } from "./movements/Stand";
import { stretchIdle } from "./movements/StretchIdle";
import { turn } from "./movements/Turn";
import { walk } from "./movements/Walk";
import { windmillIdle } from "./movements/WindmillIdle";
import { tarsBody } from "./TarsBody";
import { tarsPath } from "./TarsPath";

const PASTIMES = [
  smallMovesIdle,
  drumIdle,
  smallMovesIdle,
  cupGameIdle,
  smallMovesIdle,
  periscopeIdle,
];
const SECONDS_BETWEEN_SEARCHES = 0.5;
const STILL_SPEED_IN_METERS_PER_SECOND = 1;
const STRONG_WIND_IN_METERS_PER_SECOND = 6;
const SHORTEST_TRIP_WHILE_PLAYING_IN_METERS = 5;

const config = {
  shortestTripInMeters: 10,
  shortestRollInMeters: 40,
  secondsBetweenIdles: 10,
};

type Movement = {
  isPlaying: boolean;
  start: VoidFunction;
  stop?: VoidFunction;
  update: VoidFunction;
};

export class TarsOrchestrator {
  private movement: Movement = stand;
  private idle: Movement = stand;
  private placeToShow?: Vector3;
  private isOnTheWay = false;
  private pastimesPlayed = 0;
  private secondsPlayerStill = 0;
  private secondsToNextSearch = 0;
  private readonly destination = new Vector3();

  constructor(private readonly dragonBalls: DragonBalls) {
    eventBus.on("game-wind-start", this.onWindStart);
    eventBus.on("landmark-reach", this.onLandmarkReach);
  }

  private onWindStart = () => {
    this.placeToShow = guidingWind.targetPosition;
  };

  private onLandmarkReach = (position: Vector3) => {
    this.placeToShow = position;
  };

  private get pastime() {
    return PASTIMES[this.pastimesPlayed % PASTIMES.length];
  }

  beforePhysics() {
    this.watchPlayer();
    this.updateIdle();
    this.updatePath();

    const nextMovement = this.pickMovement();
    if (nextMovement !== this.movement) this.movement.stop?.();
    if (!this.movement.isPlaying) this.startMovement(nextMovement);

    tarsBody.straighten();
    this.movement.update();
    letThrough.update();
    this.updateBalance();
    tarsBody.update();
    if (!this.movement.isPlaying) this.finishMovement();
  }

  private updateBalance() {
    if (!tarsBody.isUpright) return;
    const isWheelOrRoof = this.movement === roll || this.movement === roofIdle;
    const isSteady = tarsBody.isStill || tarsBody.isBackOnFeet;
    if (letThrough.isPlayerInTheWay && !isWheelOrRoof) tarsBody.letGo();
    else if (isSteady) tarsBody.hold();
  }

  private pickMovement() {
    const isWayLong = tarsBody.metersToTarget > config.shortestRollInMeters;
    const canRoll = isWayLong && tarsBody.isFacingTarget;

    if (tarsBody.isTumbling) return stand;
    if (tarsBody.isOnSide) return rollFlat;
    if (!tarsBody.isUpright) return getUp;
    if (this.isOnTheWay && tarsBody.isTargetTurnSharp) return turn;
    if (this.isOnTheWay && canRoll) return roll;
    if (this.isOnTheWay) return walk;
    if (this.movement === this.idle) return this.idle;
    if (!tarsBody.isFacingTarget) return turn;
    return this.idle;
  }

  private pickIdle() {
    const isPlayerStill = this.secondsPlayerStill > 0;
    const isPlayerResting =
      this.secondsPlayerStill > config.secondsBetweenIdles;
    const isWakingUp = this.idle === sitIdle || this.idle === stretchIdle;
    const isRaining = weatherSystem.precipitation > 0;
    const windSpeed = weatherState.windVelocityXZ.length();
    const isWindStrong = windSpeed > STRONG_WIND_IN_METERS_PER_SECOND;

    if (pointing.isPlaying) return pointing;
    if (this.placeToShow && isPlayerStill) return pointing;
    if (!isPlayerResting) return stand;
    if (isRaining) return roofIdle;
    if (timeOfDay.isNight) return sitIdle;
    if (isWakingUp) return stretchIdle;
    if (isWindStrong) return windmillIdle;
    return this.pastime;
  }

  private watchPlayer() {
    const isIdling = this.movement === this.idle;
    const canPlayerMoveAround = isIdling && this.idle !== stand;
    if (canPlayerMoveAround) return;
    const playerSpeed = player.physicsVelocity.length();
    const isPlayerStill = playerSpeed < STILL_SPEED_IN_METERS_PER_SECOND;
    this.secondsPlayerStill = isPlayerStill
      ? this.secondsPlayerStill + FIXED_DELTA
      : 0;
  }

  private updateIdle() {
    const idle = this.pickIdle();
    if (idle === this.idle) return;
    this.idle = idle;
    this.isOnTheWay = true;
    this.secondsToNextSearch = 0;
  }

  private updatePath() {
    this.secondsToNextSearch -= FIXED_DELTA;
    if (this.secondsToNextSearch <= 0) this.searchPath();
    if (this.isOnTheWay) tarsBody.aimAt(tarsPath.nextPoint);
    else tarsBody.aimAt(this.placeToShow ?? player.physicsPosition);
  }

  private searchPath() {
    this.secondsToNextSearch = SECONDS_BETWEEN_SEARCHES;
    this.destination.copy(player.physicsPosition).setY(0);
    tarsPath.find(tarsBody.position, this.destination);

    const shortestTripInMeters =
      this.idle === stand
        ? config.shortestTripInMeters
        : SHORTEST_TRIP_WHILE_PLAYING_IN_METERS;
    if (tarsPath.metersToWalk > shortestTripInMeters) this.isOnTheWay = true;
    if (tarsPath.hasArrived) this.isOnTheWay = false;
  }

  private startMovement(movement: Movement) {
    if (movement === pointing) this.placeToShow = undefined;
    movement.start();
    this.movement = movement;
  }

  private finishMovement() {
    if (this.movement !== this.idle) return;
    if (this.idle === this.pastime) this.pastimesPlayed++;
    if (this.idle === periscopeIdle) this.showDragonBall();
    this.movement = stand;
    this.idle = stand;
    this.secondsPlayerStill = 0;
  }

  private showDragonBall() {
    this.placeToShow ??= this.dragonBalls.findClosestUncollected(
      player.position,
    );
  }

  debug(parent: DebugFolder) {
    const folder = parent.addFolder({ title: "Movement", expanded: false });
    folder.addBinding(config, "shortestTripInMeters", {
      label: "Shortest trip",
      min: 2.5,
      max: 20,
    });
    folder.addBinding(config, "shortestRollInMeters", {
      label: "Wheel distance",
      min: 40,
      max: 100,
    });
    walk.debug(folder);
    roll.debug(folder);
    turn.debug(folder);
    tarsBody.debug(folder);
    folder.addBinding(config, "secondsBetweenIdles", {
      label: "Seconds between idles",
      min: 1,
      max: 60,
    });
  }
}
