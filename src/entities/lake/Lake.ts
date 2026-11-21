import { Water } from "../water/Water";
import { LakeRocks } from "../lakeRocks/LakeRocks";
import { Koi } from "../koi/Koi";
import { WaterLilies } from "../waterLilies/WaterLilies";
import { Frogs } from "../frog/Frogs";
import { LakePlants } from "../lakePlants/LakePlants";

export class Lake {
  constructor() {
    new Water();
    new LakeRocks();
    new Koi();
    const waterLilies = new WaterLilies();
    new Frogs(waterLilies);
    new LakePlants();
  }
}
