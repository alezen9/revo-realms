import { Vector2, type Vector3 } from "three";
import { eventBus } from "../../engine/events/EventBus";
import { landmarks, type Landmark } from "../Landmarks";
import { player } from "../player/Player";
import { weatherSystem } from "../weather/WeatherSystem";

export class GuidingWind {
  private target?: Landmark;
  private targetArrivalRadiusSquared = 0;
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
      getDistanceSquaredToPlayer(position) <= arrivalRadiusSquared;
    if (isAlreadyThere) return;

    this.target = landmark;
    this.targetArrivalRadiusSquared = arrivalRadiusSquared;
    eventBus.emit("wind-target-change", landmarkId);
  };

  private onSwipeUp = () => {
    if (!this.target) return;
    const { position } = this.target;
    this.toTargetDirection
      .set(position.x - player.position.x, position.z - player.position.z)
      .normalize();
    weatherSystem.blowWind(this.toTargetDirection);
  };

  get targetPosition() {
    return this.target?.position;
  }

  update() {
    if (!this.target) return;
    const { position } = this.target;
    const isAtTarget =
      getDistanceSquaredToPlayer(position) <= this.targetArrivalRadiusSquared;
    if (!isAtTarget) return;

    this.target = undefined;
    eventBus.emit("wind-target-change", null);
    eventBus.emit("landmark-reach", position);
  }
}

const getDistanceSquaredToPlayer = ({ x, z }: Vector3) => {
  const dx = x - player.position.x;
  const dz = z - player.position.z;
  return dx * dx + dz * dz;
};

export const guidingWind = new GuidingWind();
