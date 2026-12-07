import type { Vector3 } from "three";
import { Terrain } from "./terrain/Terrain";
import { GrassLighting } from "./vegetation/grass/material/shading";
import { Grass } from "./vegetation/grass/Grass";
import { Flowers } from "./vegetation/flowers/Flowers";
import { Butterflies } from "./butterflies/Butterflies";
import { SpruceTrees } from "./vegetation/spruceTrees/SpruceTrees";
import { WindParticles } from "./windParticles/WindParticles";
import { WindStreaks } from "./windStreaks/WindStreaks";
import { Lake } from "./lake/Lake";
import { DragonBalls } from "./dragonBalls/DragonBalls";
import { FootballPitch } from "./landmarks/footballPitch/FootballPitch";
import { LeviathanAxe } from "./landmarks/leviathanAxe/LeviathanAxe";
import { DragonSlayerSword } from "./landmarks/dragonSlayerSword/DragonSlayerSword";
import { Yoru } from "./landmarks/yoru/Yoru";
import { Zangetsu } from "./landmarks/zangetsu/Zangetsu";
import { GokuStatue } from "./landmarks/gokuStatue/GokuStatue";
import { Expedition33Flag } from "./landmarks/expedition33/Expedition33Flag";
import { Campfire } from "./landmarks/campfire/Campfire";
import { getAnchorPosition } from "./landmarks/placeAtAnchor";
import type { Player } from "./player/Player";
import { landmarks } from "./Landmarks";

export class Realm {
  private readonly terrain: Terrain;
  private readonly grass: Grass;
  private readonly flowers;
  private readonly butterflies;
  private readonly windParticles;
  private readonly windStreaks;
  private readonly dragonBalls;
  private readonly lake;
  private readonly spruce: SpruceTrees;
  private readonly flag: Expedition33Flag;
  private readonly landmarkProps: { dispose: VoidFunction }[];

  constructor(initialPosition: Vector3) {
    this.flowers = new Flowers();
    this.butterflies = new Butterflies();
    this.windParticles = new WindParticles();
    this.windStreaks = new WindStreaks();
    this.dragonBalls = new DragonBalls();
    this.spruce = new SpruceTrees();
    this.spruce.colliders.update(initialPosition);
    this.lake = new Lake();

    const grassLighting = new GrassLighting();
    this.terrain = new Terrain(grassLighting);
    this.grass = new Grass(initialPosition, grassLighting);
    new FootballPitch();
    const campfire = getAnchorPosition("campfire");
    const ironReach = getAnchorPosition("dragon-slayer");
    const statue = getAnchorPosition("goku-statue");
    const flag = getAnchorPosition("expedition-33-flag");
    landmarks.register({
      name: "Ember Nook",
      icon: "fire",
      position: campfire,
      arrivalRadius: 15,
    });
    landmarks.register({
      name: "Iron Reach",
      icon: "sword",
      position: ironReach,
      arrivalRadius: 20,
    });
    landmarks.register({
      name: "The Warden",
      icon: "dragonball",
      position: statue,
      arrivalRadius: 20,
    });
    landmarks.register({
      name: "Farwatch",
      icon: "flag",
      position: flag,
      arrivalRadius: 15,
    });
    this.flag = new Expedition33Flag();
    this.landmarkProps = [
      new Campfire(),
      new LeviathanAxe(),
      new DragonSlayerSword(),
      new Yoru(),
      new Zangetsu(),
      new GokuStatue(),
      this.flag,
    ];
  }

  beforePhysics(delta: number, position: Vector3, velocity: Vector3) {
    this.terrain.beforePhysics(position);
    this.spruce.colliders.update(position);
    this.lake.beforePhysics(delta, position, velocity);
  }

  afterPhysics() {
    this.lake.afterPhysics();
  }

  update(delta: number, player: Player, alpha: number) {
    const { position, radius, isGrounded, isInWater } = player;
    this.terrain.update(position);
    this.grass.update(delta, position, isGrounded);
    this.flowers.update(delta, position);
    this.butterflies.update(position);
    this.windParticles.update(delta, position);
    this.windStreaks.update(delta, position);
    this.dragonBalls.update(delta, position);
    this.lake.update(delta, position, radius, isInWater, alpha);
    this.spruce.update(delta);
    this.flag.update(delta, position, radius);
  }

  readGrassStats = () => this.grass.readMonitoringStats();

  dispose() {
    for (const landmark of this.landmarkProps) landmark.dispose();
    this.lake.dispose();
    this.spruce.dispose();
  }
}
