import { Frustum, Matrix4, Sphere, SphereGeometry, type Vector3 } from "three";
import type { State } from "../../Game";
import { eventBus, frogSpots, stage } from "../../systems";
import type { Water } from "../water/Water";
import { Frog } from "./Frog";
import { FrogMaterial } from "./FrogMaterial";
import { config } from "./frogsConfig";
import { debugFrogs } from "./frogsDebug";

const { BIG_FROG, SMALL_FROG, ALERT_RADIUS } = config;

export class Frogs {
  private frogs: Frog[];
  private cameraFrustum = new Frustum();
  private cameraViewProjection = new Matrix4();
  private respawnBounds = new Sphere();

  constructor(water: Water) {
    const material = new FrogMaterial();
    const shadowGeometry = new SphereGeometry(1, 8, 6);
    const bigFrog = new Frog(BIG_FROG, material, shadowGeometry, water);
    const smallFrog = new Frog(SMALL_FROG, material, shadowGeometry, water);
    this.frogs = [bigFrog, smallFrog];

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugFrogs(this.frogs);
  }

  private onEngineUpdate = ({ player, delta }: State) => {
    const { position } = player;
    for (const frog of this.frogs) {
      frog.update(delta);
      if (frog.isHidden) this.respawn(frog, position);
      else if (frog.isSitting) this.reactToPlayer(frog, position);
    }
  };

  private reactToPlayer(frog: Frog, playerPosition: Vector3) {
    const { position } = frog.root;
    const playerDistanceSquared = horizontalDistanceSquared(
      position,
      playerPosition,
    );
    const isStartled = playerDistanceSquared < ALERT_RADIUS ** 2;
    if (!isStartled) return;

    const safeSpotId = this.findSafeSpot(frog, playerPosition);
    if (safeSpotId === null) {
      frog.escape(playerPosition);
      return;
    }
    frog.leapTo(safeSpotId);
  }

  private findSafeSpot(frog: Frog, playerPosition: Vector3) {
    const { position } = frog.root;
    const { positions } = frogSpots;
    let safestSpotId: number | null = null;
    let safestPlayerDistanceSquared = ALERT_RADIUS ** 2;
    for (let spotId = 0; spotId < positions.length; spotId++) {
      const spot = positions[spotId];
      const leapSquared = horizontalDistanceSquared(position, spot);
      const isReachable = leapSquared < frog.maxLeap ** 2;
      if (!isReachable || this.isSpotTaken(spotId)) continue;

      const playerDistanceSquared = horizontalDistanceSquared(
        spot,
        playerPosition,
      );
      const isSafer = playerDistanceSquared > safestPlayerDistanceSquared;
      if (!isSafer) continue;
      safestSpotId = spotId;
      safestPlayerDistanceSquared = playerDistanceSquared;
    }
    return safestSpotId;
  }

  private respawn(frog: Frog, playerPosition: Vector3) {
    const { playerCamera } = stage;
    this.cameraViewProjection.multiplyMatrices(
      playerCamera.projectionMatrix,
      playerCamera.matrixWorldInverse,
    );
    this.cameraFrustum.setFromProjectionMatrix(this.cameraViewProjection);
    this.respawnBounds.radius = frog.size;

    const { positions } = frogSpots;
    let respawnSpotId: number | null = null;
    let hiddenSpotCount = 0;
    for (let spotId = 0; spotId < positions.length; spotId++) {
      const spot = positions[spotId];
      const playerDistanceSquared = horizontalDistanceSquared(
        spot,
        playerPosition,
      );
      const isOutsideAlert = playerDistanceSquared > ALERT_RADIUS ** 2;
      if (!isOutsideAlert || this.isSpotTaken(spotId)) continue;
      this.respawnBounds.center.copy(spot);
      const isInView = this.cameraFrustum.intersectsSphere(this.respawnBounds);
      if (isInView) continue;

      hiddenSpotCount++;
      const pick = Math.random() * hiddenSpotCount;
      const isPicked = pick < 1;
      if (isPicked) respawnSpotId = spotId;
    }
    if (respawnSpotId === null) return;
    frog.appear(respawnSpotId);
  }

  private isSpotTaken(spotId: number) {
    return this.frogs.some((frog) => frog.claimedSpotId === spotId);
  }
}

const horizontalDistanceSquared = (from: Vector3, to: Vector3) =>
  (from.x - to.x) ** 2 + (from.z - to.z) ** 2;
