import type { Vector3 } from "three";
import { Terrain } from "./terrain/Terrain";
import { GrassLighting } from "./vegetation/grass/GrassMaterial";
import { Grass } from "./vegetation/grass/Grass";
import { Flowers } from "./vegetation/flowers/Flowers";
import { Butterflies } from "./butterflies/Butterflies";
import { SpruceTrees } from "./vegetation/spruceTrees/SpruceTrees";
import { WindParticles } from "./windParticles/WindParticles";
import { WindStreaks } from "./windStreaks/WindStreaks";
import { Water } from "./lake/Water";
import { FrogSpots } from "./lake/FrogSpots";
import { LakeRocks } from "./lake/LakeRocks";
import { LakePlants } from "./lake/LakePlants";
import { Koi } from "./lake/Koi";
import { WaterLilies } from "./lake/WaterLilies";
import { Frogs } from "./lake/Frogs";
import { DragonBalls } from "./landmarks/DragonBalls";
import { FootballPitch } from "./landmarks/FootballPitch";
import { LeviathanAxe } from "./landmarks/LeviathanAxe";
import { DragonSlayerSword } from "./landmarks/DragonSlayerSword";
import { Yoru } from "./landmarks/Yoru";
import { Zangetsu } from "./landmarks/Zangetsu";
import { GokuStatue } from "./landmarks/GokuStatue";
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
  private readonly water: Water;
  private readonly koi: Koi;
  private readonly lilies: WaterLilies;
  private readonly frogs: Frogs;
  private readonly spruce: SpruceTrees;
  private readonly flag: Expedition33Flag;

  constructor(initialPosition: Vector3) {
    this.flowers = new Flowers();
    this.butterflies = new Butterflies();
    this.windParticles = new WindParticles();
    this.windStreaks = new WindStreaks();
    this.dragonBalls = new DragonBalls();
    this.spruce = new SpruceTrees();
    this.spruce.colliders.update(initialPosition);
    this.water = new Water();
    const frogSpots = new FrogSpots();
    new LakeRocks(frogSpots);
    this.koi = new Koi();
    this.lilies = new WaterLilies(frogSpots, this.water.ripples);
    this.frogs = new Frogs(frogSpots, this.water);
    new LakePlants();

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
    new Campfire();
    new LeviathanAxe();
    new DragonSlayerSword();
    new Yoru();
    new Zangetsu();
    new GokuStatue();
  }

  beforePhysics(delta: number, position: Vector3, velocity: Vector3) {
    this.terrain.beforePhysics(position);
    this.spruce.colliders.update(position);
    this.lilies.beforePhysics(delta, position, velocity);
    this.frogs.beforePhysics(delta, position);
  }

  afterPhysics() {
    this.lilies.afterPhysics();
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
    this.water.update(delta, position, radius, isInWater);
    this.koi.update(delta, position);
    this.lilies.update(position, alpha);
    this.frogs.update(alpha);
    this.spruce.update(delta);
    this.flag.update(delta, position, radius);
  }

  readGrassStats = () => this.grass.readMonitoringStats();
}
