import { Terrain } from "./terrain/Terrain";
import { Tars } from "./tars/Tars";
import { Grass } from "./vegetation/grass/Grass";
import { Flowers } from "./vegetation/flowers/Flowers";
import { Butterflies } from "./butterflies/Butterflies";
import { SpruceTrees } from "./vegetation/spruceTrees/SpruceTrees";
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
import { ripples } from "./Ripples";

export class Realm {
  private readonly terrain: Terrain;
  private readonly tars: Tars;
  private readonly grass: Grass;
  private readonly flowers;
  private readonly dragonBalls;
  private readonly koi: Koi;
  private readonly lilies: WaterLilies;
  private readonly frogs: Frogs;
  private readonly spruce: SpruceTrees;
  private readonly flag: Expedition33Flag;
  private readonly campfire: Campfire;

  constructor() {
    this.flowers = new Flowers();
    new Butterflies();
    this.dragonBalls = new DragonBalls();
    this.spruce = new SpruceTrees();
    this.spruce.colliders.update();
    const water = new Water();
    const frogSpots = new FrogSpots();
    new LakeRocks(frogSpots);
    this.koi = new Koi();
    this.lilies = new WaterLilies(frogSpots);
    this.frogs = new Frogs(frogSpots, water);
    new LakePlants();

    this.terrain = new Terrain();
    this.tars = new Tars(this.terrain, this.dragonBalls);
    this.grass = new Grass();
    new FootballPitch();
    this.campfire = new Campfire();
    new LeviathanAxe();
    new DragonSlayerSword();
    new Yoru();
    new Zangetsu();
    new GokuStatue();
    this.flag = new Expedition33Flag();
  }

  beforePhysics() {
    this.terrain.beforePhysics();
    this.spruce.colliders.update();
    this.lilies.beforePhysics();
    this.frogs.beforePhysics();
    this.tars.beforePhysics();
  }

  afterPhysics() {
    this.lilies.afterPhysics();
  }

  update() {
    this.terrain.update();
    this.grass.update();
    this.flowers.update();
    this.dragonBalls.update();
    this.koi.update();
    this.lilies.update();
    this.frogs.update();
    this.spruce.update();
    this.flag.update();
    this.campfire.update();
    ripples.update();
  }

  readGrassStats = () => this.grass.readMonitoringStats();
}
