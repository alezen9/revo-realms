import { Vector2, type Vector3 } from "three";
import { eventBus } from "../../engine/events/EventBus";
import { landmarks, type Landmark } from "../Landmarks";
import { weatherSystem } from "../weather/WeatherSystem";

export class GuidingWind {
  private target?: Landmark;
  private targetArrivalRadiusSquared = 0;
  private targetPositionXZ = new Vector2();
  private playerPositionXZ = new Vector2();
  private hasPlayerPosition = false;
  private toTargetDirection = new Vector2();

  constructor() {
    eventBus.on("landmark-select", this.onLandmarkSelect);
    eventBus.on("swipe-up", this.onSwipeUp);
  }

  private onLandmarkSelect = (landmarkId: string) => {
    const landmark = landmarks.getById(landmarkId);
    if (!landmark) return;

    const { position, arrivalRadius } = landmark;
    const arrivalRadiusSquared = arrivalRadius * arrivalRadius;
    const isAlreadyThere =
      this.hasPlayerPosition &&
      this.getDistanceSquaredToPlayer(position) <= arrivalRadiusSquared;
    if (isAlreadyThere) return;

    this.target = landmark;
    this.targetArrivalRadiusSquared = arrivalRadiusSquared;
    this.targetPositionXZ.set(position.x, position.z);
    eventBus.emit("wind-target-change", landmarkId);
  };

  private onSwipeUp = () => {
    if (!this.target) return;
    this.toTargetDirection
      .subVectors(this.targetPositionXZ, this.playerPositionXZ)
      .normalize();
    weatherSystem.setWindDirection(this.toTargetDirection);
    weatherSystem.blowWind();
  };

  update(playerPosition: Vector3) {
    this.playerPositionXZ.set(playerPosition.x, playerPosition.z);
    this.hasPlayerPosition = true;
    this.clearTargetIfReached();
  }

  private clearTargetIfReached() {
    if (!this.target) return;
    const isAtTarget =
      this.getDistanceSquaredToPlayer(this.target.position) <=
      this.targetArrivalRadiusSquared;
    if (!isAtTarget) return;

    this.target = undefined;
    eventBus.emit("wind-target-change", null);
  }

  private getDistanceSquaredToPlayer(position: Vector3) {
    const dx = position.x - this.playerPositionXZ.x;
    const dz = position.z - this.playerPositionXZ.y;
    return dx * dx + dz * dz;
  }
}

export const guidingWind = new GuidingWind();
