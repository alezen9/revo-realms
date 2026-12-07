import { FrogSpots } from "../FrogSpots";
import type { Vector3 } from "three";
import { Water } from "../water/Water";
import { LakeRocks } from "../lakeRocks/LakeRocks";
import { Koi } from "../koi/Koi";
import { WaterLilies } from "../waterLilies/WaterLilies";
import { Frogs } from "../frog/Frogs";
import { LakePlants } from "../lakePlants/LakePlants";

export class Lake {
  private readonly water;
  private readonly rocks: LakeRocks;
  private readonly plants: LakePlants;
  private readonly koi: Koi;
  private readonly lilies: WaterLilies;
  private readonly frogs: Frogs;

  constructor() {
    const water = new Water();
    this.water = water;
    const frogSpots = new FrogSpots();
    this.rocks = new LakeRocks(frogSpots);
    this.koi = new Koi();
    this.lilies = new WaterLilies(frogSpots, water.ripples);
    this.frogs = new Frogs(frogSpots, water);
    this.plants = new LakePlants();
  }

  dispose() {
    this.plants.dispose();
    this.frogs.dispose();
    this.lilies.dispose();
    this.koi.dispose();
    this.rocks.dispose();
    this.water.dispose();
  }

  get surfaceHeight() {
    return this.water.surfaceHeight;
  }

  beforePhysics(delta: number, position: Vector3, velocity: Vector3) {
    this.lilies.beforePhysics(delta, position, velocity);
    this.frogs.beforePhysics(delta, position);
  }

  afterPhysics() {
    this.lilies.afterPhysics();
  }

  update(
    delta: number,
    position: Vector3,
    radius: number,
    isInWater: boolean,
    alpha: number,
  ) {
    this.water.update(delta, position, radius, isInWater);
    this.koi.update(delta, position);
    this.lilies.update(position, alpha);
    this.frogs.update(alpha);
  }
}
