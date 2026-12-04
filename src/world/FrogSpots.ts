import type { Vector3 } from "three";

export class FrogSpots {
  private spots: Vector3[] = [];

  get positions(): readonly Vector3[] {
    return this.spots;
  }

  register(position: Vector3) {
    const spotId = this.spots.length;
    const spot = position.clone();
    this.spots.push(spot);
    return spotId;
  }

  updatePosition(spotId: number, position: Vector3) {
    this.spots[spotId].copy(position);
  }
}
