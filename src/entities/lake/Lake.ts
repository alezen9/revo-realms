import { Water } from "../water/Water";
import { LakeRocks } from "../lakeRocks/LakeRocks";
import { Koi } from "../koi/Koi";
import { WaterLilies } from "../waterLilies/WaterLilies";
import { Frogs } from "../frog/Frogs";
import { LakePlants } from "../lakePlants/LakePlants";

export class Lake {
  readonly surfaceHeight: number;

  constructor() {
    const water = new Water();
    this.surfaceHeight = water.surfaceHeight;
    new LakeRocks();
    new Koi();
    new WaterLilies(water.ripples);
    new Frogs(water);
    new LakePlants();
  }
}
