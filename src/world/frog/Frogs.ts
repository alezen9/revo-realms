import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import type { Physics } from "../../physics/Physics";
import type { FrogSpots } from "../FrogSpots";
import { Sphere, SphereGeometry, type Vector3 } from "three";

import type { Water } from "../water/Water";
import { Frog } from "./Frog";
import { FrogMaterial } from "./FrogMaterial";
import { config } from "./frogsConfig";
import { debugFrogs } from "./frogsDebug";

const { BIG_FROG, SMALL_FROG, ALERT_RADIUS } = config;

type FrogsDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
  frogSpots: FrogSpots;
};

export class Frogs {
  private readonly disposers: VoidFunction[] = [];

  private frogs: Frog[];
  private respawnBounds = new Sphere();

  private readonly stage: Stage;
  private readonly frogSpots: FrogSpots;

  constructor(
    {
      assets,
      graphics,
      stage,
      debugPanel,
      physicsWorld,
      frogSpots,
    }: FrogsDependencies,
    water: Water,
  ) {
    this.stage = stage;
    this.frogSpots = frogSpots;

    const { frogDiffuse, frogNormal } = assets.resources;
    const material = new FrogMaterial(
      graphics.atmosphere,
      frogDiffuse,
      frogNormal,
    );
    const shadowGeometry = new SphereGeometry(1, 8, 6);
    this.disposers.push(material.dispose.bind(material));
    this.disposers.push(shadowGeometry.dispose.bind(shadowGeometry));
    const bigFrog = new Frog(
      { assets, graphics, stage, physicsWorld, frogSpots },
      BIG_FROG,
      material,
      shadowGeometry,
      water,
    );
    const smallFrog = new Frog(
      { assets, graphics, stage, physicsWorld, frogSpots },
      SMALL_FROG,
      material,
      shadowGeometry,
      water,
    );
    this.frogs = [bigFrog, smallFrog];
    for (const frog of this.frogs) this.disposers.push(frog.dispose.bind(frog));

    const folder = debugFrogs(debugPanel, this.frogs);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  beforePhysics(delta: number, playerPosition: Vector3) {
    for (const frog of this.frogs) {
      frog.beforePhysics(delta);
      if (frog.isHidden) this.respawn(frog, playerPosition);
      else if (frog.isSitting) this.reactToPlayer(frog, playerPosition);
    }
  }

  update(alpha: number) {
    for (const frog of this.frogs) frog.update(alpha);
  }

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
    const { positions } = this.frogSpots;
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
    this.respawnBounds.radius = frog.size;

    const { positions } = this.frogSpots;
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
      const isInView = this.stage.isInPlayerFrustum(this.respawnBounds);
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
