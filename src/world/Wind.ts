import { MathUtils, Vector2, type Vector3 } from "three";
import { Fn, mix, smoothstep, uniform } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { eventBus } from "../engine/events/EventBus";
import { landmarks, type Landmark } from "./Landmarks";

type Phase = "idle" | "direction" | "start" | "ramp" | "hold" | "end" | "decay";

const MAX_INTENSITY = 1;
const RAMP_RATE_PER_SECOND = 1.5;
const DECAY_RATE_PER_SECOND = 0.85;
const HOLD_SECONDS = 3;
const UPDATE_INTERVAL_FRAMES = 4;
const GUST_CELLS_PER_NOISE_TILE = 8;

export const gustUniforms = {
  uGustTravelSpeed: uniform(7.5),
  uGustTravel: uniform(new Vector2(0, 0)),
  uGustSize: uniform(8),
  uGustContrast: uniform(1),
};

export class Wind {
  readonly uDirection = uniform(new Vector2(0, -1));
  readonly uIntensityDirectional = uniform(0);

  private phase: Phase = "idle";
  private target?: Landmark;
  private targetArrivalRadiusSquared = 0;
  private targetPositionXZ = new Vector2();
  private playerPositionXZ = new Vector2();
  private hasPlayerPosition = false;
  private toTargetDirection = new Vector2();
  private holdElapsedSeconds = 0;
  private framesUntilUpdate = UPDATE_INTERVAL_FRAMES + 1;
  private elapsedSinceUpdate = 0;

  constructor() {
    eventBus.on("swipe-up", this.onSwipeUp);
  }

  activateLandmark = (landmarkId: string) => {
    const landmark = landmarks.getById(landmarkId);
    if (!landmark) return false;

    const { position, arrivalRadius } = landmark;
    const arrivalRadiusSquared = arrivalRadius * arrivalRadius;
    const isAlreadyThere =
      this.hasPlayerPosition &&
      this.getDistanceSquaredToPlayer(position) <= arrivalRadiusSquared;
    if (isAlreadyThere) return false;

    this.target = landmark;
    this.targetArrivalRadiusSquared = arrivalRadiusSquared;
    this.targetPositionXZ.set(position.x, position.z);
    eventBus.emit("wind-target-change", landmarkId);
    return true;
  };

  get activeLandmarkId() {
    if (!this.target) return null;
    return this.target.id;
  }

  advanceGusts(delta: number) {
    gustUniforms.uGustTravel.value.addScaledVector(
      this.uDirection.value,
      gustUniforms.uGustTravelSpeed.value * delta,
    );
  }

  private onSwipeUp = () => {
    if (!this.target || this.phase !== "idle") return;
    this.phase = "direction";
  };

  update(delta: number, playerPosition: Vector3) {
    this.playerPositionXZ.set(playerPosition.x, playerPosition.z);
    this.hasPlayerPosition = true;
    this.clearTargetIfReached();

    this.framesUntilUpdate--;
    this.elapsedSinceUpdate += delta;
    if (this.framesUntilUpdate > 0) return;
    const elapsed = this.elapsedSinceUpdate;
    this.elapsedSinceUpdate = 0;
    this.framesUntilUpdate = UPDATE_INTERVAL_FRAMES;

    if (this.phase === "direction") return this.directionPhase();
    if (this.phase === "start") return this.startPhase();
    if (this.phase === "ramp") return this.rampPhase(elapsed);
    if (this.phase === "hold") return this.holdPhase(elapsed);
    if (this.phase === "end") return this.endPhase();
    if (this.phase === "decay") return this.decayPhase(elapsed);
  }

  private directionPhase() {
    if (!this.target) {
      this.phase = "idle";
      return;
    }

    this.toTargetDirection.subVectors(
      this.targetPositionXZ,
      this.playerPositionXZ,
    );
    this.uDirection.value.copy(this.toTargetDirection.normalize());
    this.phase = "start";
  }

  private startPhase() {
    eventBus.emit("game-wind-start");
    this.phase = "ramp";
  }

  private rampPhase(delta: number) {
    this.uIntensityDirectional.value = MathUtils.clamp(
      this.uIntensityDirectional.value + delta * RAMP_RATE_PER_SECOND,
      0,
      MAX_INTENSITY,
    );
    if (this.uIntensityDirectional.value === MAX_INTENSITY) this.phase = "hold";
  }

  private holdPhase(delta: number) {
    this.holdElapsedSeconds += delta;
    if (this.holdElapsedSeconds < HOLD_SECONDS) return;
    this.phase = "end";
    this.holdElapsedSeconds = 0;
  }

  private endPhase() {
    eventBus.emit("game-wind-end");
    this.phase = "decay";
  }

  private decayPhase(delta: number) {
    this.uIntensityDirectional.value = MathUtils.clamp(
      this.uIntensityDirectional.value - delta * DECAY_RATE_PER_SECOND,
      0,
      MAX_INTENSITY,
    );
    if (this.uIntensityDirectional.value === 0) this.phase = "idle";
  }

  private clearTargetIfReached() {
    if (!this.target) return;
    const isAtTarget =
      this.getDistanceSquaredToPlayer(this.target.position) <=
      this.targetArrivalRadiusSquared;
    if (!isAtTarget) return;

    this.target = undefined;
    eventBus.emit("wind-target-change", null);
    if (this.phase === "direction") this.phase = "idle";
  }

  private getDistanceSquaredToPlayer(position: Vector3) {
    const dx = position.x - this.playerPositionXZ.x;
    const dz = position.z - this.playerPositionXZ.y;
    return dx * dx + dz * dz;
  }
}

export const wind = new Wind();

export const computeGust = Fn<
  [positionXZ: Node<"vec2">, noise: TextureNode],
  Node<"float">
>(([positionXZ, noise]) => {
  const gustUv = positionXZ
    .sub(gustUniforms.uGustTravel)
    .div(gustUniforms.uGustSize.mul(GUST_CELLS_PER_NOISE_TILE));
  const gustNoise = noise.sample(gustUv).g;
  const gustShape = smoothstep(0.36, 0.61, gustNoise);
  return mix(1, gustShape, gustUniforms.uGustContrast);
});
