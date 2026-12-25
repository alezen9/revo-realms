import { Vector3 } from "three";
import type { DebugFolder } from "../../engine/debug/DebugPanel";
import { timeOfDay } from "../../engine/environment/TimeOfDay";
import { weatherState } from "../../engine/environment/weatherState";
import { eventBus } from "../../engine/events/EventBus";
import { FIXED_DELTA_IN_SECONDS } from "../../engine/time/FixedStep";
import { guidingWind } from "../guidingWind/GuidingWind";
import type { DragonBalls } from "../landmarks/DragonBalls";
import { isOnPitch } from "../landmarks/footballPitch/FootballPitch";
import { player } from "../player/Player";
import { weatherSystem } from "../weather/WeatherSystem";
import { cupGameIdle } from "./movements/CupGameIdle";
import { drumIdle } from "./movements/DrumIdle";
import { getUp } from "./movements/GetUp";
import { kick } from "./movements/Kick";
import { letThrough } from "./movements/LetThrough";
import { loseBalance } from "./movements/LoseBalance";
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
import { run, walk } from "./movements/Walk";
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
const MOVEMENTS_THAT_CAN_LOSE_BALANCE: Movement[] = [
  stand,
  turn,
  walk,
  run,
  ...PASTIMES,
];
const IDLES_WITH_PLAYER_IN_PLACE: Movement[] = [stand, roofIdle, kick];
const MOVEMENTS_OF_RAPIER: Movement[] = [loseBalance, rollFlat];
const ARRIVAL_DISTANCE_IN_METERS = 11;
const ROOF_ARRIVAL_DISTANCE_IN_METERS = 3;
const SECONDS_BETWEEN_PATH_SEARCHES = 0.5;
const SECONDS_BEFORE_KICK = 1;
const FASTEST_STILL_PLAYER_SPEED_IN_METERS_PER_SECOND = 1;
const STRONG_WIND_IN_METERS_PER_SECOND = 6;
const SHORTEST_REMAINING_ROLL_IN_METERS = 33;

const config = {
  shortestTripInMeters: 5,
  shortestRollInMeters: 40,
  secondsBeforeIdle: 10,
};

type Movement = {
  isPlaying: boolean;
  start: VoidFunction;
  stop?: VoidFunction;
  update: VoidFunction;
};

export class TarsOrchestrator {
  private currentMovement: Movement = stand;
  private chosenIdle: Movement = stand;
  private pastimesPlayed = 0;
  private placeToPointAt?: Vector3;
  private hasGoalToCelebrate = false;
  private isGoingToPlayer = true;
  private secondsPlayerStill = 0;
  private secondsToPathSearch = 0;
  private readonly destination = new Vector3();

  constructor(private readonly dragonBalls: DragonBalls) {
    eventBus.on("game-wind-start", this.onWindStart);
    eventBus.on("landmark-reach", this.onLandmarkReach);
    eventBus.on("football-goal", this.onFootballGoal);
  }

  private onWindStart = () => {
    this.placeToPointAt = guidingWind.targetPosition;
  };

  private onLandmarkReach = (position: Vector3) => {
    this.placeToPointAt = position;
  };

  private onFootballGoal = () => {
    this.hasGoalToCelebrate = true;
  };

  private get pastime() {
    return PASTIMES[this.pastimesPlayed % PASTIMES.length];
  }

  private get isIdle() {
    return this.currentMovement === this.chosenIdle;
  }

  beforePhysics() {
    this.countSecondsPlayerStill();
    this.updateIdle();
    this.updateTarget();
    letThrough.update();

    const nextMovement = this.pickMovement();
    if (nextMovement !== this.currentMovement) this.currentMovement.stop?.();
    if (nextMovement === loseBalance || !this.currentMovement.isPlaying)
      this.startMovement(nextMovement);

    tarsBody.resetToStanding();
    this.currentMovement.update();
    tarsBody.update();
    if (this.isIdle && !this.currentMovement.isPlaying) this.finishIdle();
  }

  private pickMovement() {
    const canLoseBalance = MOVEMENTS_THAT_CAN_LOSE_BALANCE.includes(
      this.currentMovement,
    );
    const shortestRollInMeters =
      this.currentMovement === roll
        ? SHORTEST_REMAINING_ROLL_IN_METERS
        : config.shortestRollInMeters;
    const isTargetFar = tarsBody.metersToTarget > shortestRollInMeters;
    const canRoll = isTargetFar && tarsBody.isFacingTarget;
    const isPlayingFootball = isOnPitch(player.physicsPosition);

    if (canLoseBalance && letThrough.isPlayerAboutToHit) return loseBalance;
    if (tarsBody.isOnSide) return rollFlat;
    if (!tarsBody.isUpright) return getUp;
    if (this.isGoingToPlayer && !tarsBody.canTurnWhileWalking) return turn;
    if (this.isGoingToPlayer && canRoll) return roll;
    if (this.isGoingToPlayer && isPlayingFootball) return run;
    if (this.isGoingToPlayer) return walk;
    if (!this.isIdle && !tarsBody.isFacingTarget) return turn;
    return this.chosenIdle;
  }

  private pickIdle() {
    const isPlayerStill = this.secondsPlayerStill > 0;
    const isReadyForKick =
      isOnPitch(player.physicsPosition) &&
      this.secondsPlayerStill > SECONDS_BEFORE_KICK;
    const isPlayerResting = this.secondsPlayerStill > config.secondsBeforeIdle;
    const isWakingUp =
      this.chosenIdle === sitIdle || this.chosenIdle === stretchIdle;
    const isRaining = weatherSystem.precipitation > 0;
    const windSpeed = weatherState.windVelocityXZ.length();
    const isWindStrong = windSpeed > STRONG_WIND_IN_METERS_PER_SECOND;

    if (this.currentMovement === pointing) return pointing;
    if (this.placeToPointAt && isPlayerStill) return pointing;
    if (this.hasGoalToCelebrate && isPlayerStill) return drumIdle;
    if (isReadyForKick) return kick;
    if (!isPlayerResting) return stand;
    if (isRaining) return roofIdle;
    if (timeOfDay.isNight) return sitIdle;
    if (isWakingUp) return stretchIdle;
    if (isWindStrong) return windmillIdle;
    return this.pastime;
  }

  private countSecondsPlayerStill() {
    const canPlayerMoveAround =
      this.isIdle && !IDLES_WITH_PLAYER_IN_PLACE.includes(this.chosenIdle);
    if (canPlayerMoveAround) return;
    const playerSpeed = player.physicsVelocity.length();
    const isPlayerStill =
      playerSpeed < FASTEST_STILL_PLAYER_SPEED_IN_METERS_PER_SECOND;
    this.secondsPlayerStill = isPlayerStill
      ? this.secondsPlayerStill + FIXED_DELTA_IN_SECONDS
      : 0;
  }

  private updateIdle() {
    const idle = this.pickIdle();
    if (idle === this.chosenIdle) return;
    this.chosenIdle = idle;
    this.isGoingToPlayer = true;
    this.secondsToPathSearch = 0;
  }

  private updateTarget() {
    this.secondsToPathSearch -= FIXED_DELTA_IN_SECONDS;
    const isMovementOver = !this.currentMovement.isPlaying;
    if (isMovementOver || this.secondsToPathSearch <= 0) this.searchPath();
    if (this.isGoingToPlayer) tarsBody.setTarget(tarsPath.nextPoint);
    else tarsBody.setTarget(this.placeToPointAt ?? player.physicsPosition);
  }

  private searchPath() {
    this.secondsToPathSearch = SECONDS_BETWEEN_PATH_SEARCHES;
    this.destination.copy(player.physicsPosition).setY(0);
    let arrivalDistanceInMeters = ARRIVAL_DISTANCE_IN_METERS;
    if (this.chosenIdle === roofIdle)
      arrivalDistanceInMeters = ROOF_ARRIVAL_DISTANCE_IN_METERS;
    if (this.chosenIdle === kick) {
      this.destination.copy(kick.findStartPosition());
      arrivalDistanceInMeters = 0;
    }
    tarsPath.findPath(
      tarsBody.position,
      this.destination,
      arrivalDistanceInMeters,
    );

    if (tarsPath.metersToWalk > config.shortestTripInMeters)
      this.isGoingToPlayer = true;
    if (tarsPath.hasArrived) this.isGoingToPlayer = false;
  }

  private startMovement(movement: Movement) {
    if (movement === pointing) this.placeToPointAt = undefined;
    if (MOVEMENTS_OF_RAPIER.includes(movement)) tarsBody.handToRapier();
    else tarsBody.takeFromRapier();
    movement.start();
    this.currentMovement = movement;
  }

  private finishIdle() {
    if (this.chosenIdle === this.pastime) this.pastimesPlayed++;
    if (this.chosenIdle === periscopeIdle) this.pointAtDragonBall();
    if (this.chosenIdle === drumIdle) this.hasGoalToCelebrate = false;
    this.currentMovement = stand;
    this.chosenIdle = stand;
    this.secondsPlayerStill = 0;
  }

  private pointAtDragonBall() {
    this.placeToPointAt ??= this.dragonBalls.findClosest(player.position);
  }

  debug(parent: DebugFolder) {
    const folder = parent.addFolder({ title: "Movement", expanded: false });
    folder.addBinding(config, "shortestTripInMeters", {
      label: "Shortest trip",
      min: 2.5,
      max: 20,
    });
    folder.addBinding(config, "shortestRollInMeters", {
      label: "Shortest roll",
      min: 40,
      max: 100,
    });
    folder.addBinding(config, "secondsBeforeIdle", {
      label: "Seconds before idle",
      min: 1,
      max: 60,
    });
  }
}
