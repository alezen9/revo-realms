import { startEnvironmentWind } from "./environment/wind";
import { Terrain } from "./terrain/Terrain";
import { Grass } from "./environment/grass/Grass";
import { Flowers } from "./environment/flowers/Flowers";
import { Pampas } from "./environment/pampas/Pampas";
import { PineTrees } from "./pineTrees/PineTrees";
import { WindParticles } from "./windParticles/WindParticles";
import { WindStreaks } from "./windStreaks/WindStreaks";
import { LeviathanAxe } from "./landmarks/leviathanAxe/LeviathanAxe";
import { DragonSlayerSword } from "./landmarks/dragonSlayerSword/DragonSlayerSword";
import { Yoru } from "./landmarks/yoru/Yoru";
import { Zangetsu } from "./landmarks/zangetsu/Zangetsu";
import { GokuStatue } from "./landmarks/gokuStatue/GokuStatue";
import { Expedition33Flag } from "./landmarks/expedition33/Expedition33Flag";
import { Water } from "./water/Water";
import { Koi } from "./koi/Koi";
import { DragonBalls } from "./dragonBalls/DragonBalls";
import { LakeRocks } from "./lakeRocks/LakeRocks";
import { WaterLilies } from "./waterLilies/WaterLilies";
import { LakePlants } from "./lakePlants/LakePlants";
import { Campfire } from "./landmarks/campfire/Campfire";
import { FootballPitch } from "./landmarks/footballPitch/FootballPitch";

export class RevoRealm {
  constructor() {
    startEnvironmentWind();
    new Terrain();
    new Grass();
    new Flowers();
    new Pampas();
    new PineTrees();
    new WindParticles();
    new WindStreaks();
    new LeviathanAxe();
    new DragonSlayerSword();
    new Yoru();
    new Zangetsu();
    new DragonBalls();
    new GokuStatue();
    new Expedition33Flag();
    new Water();
    new LakeRocks();
    new Koi();
    new WaterLilies();
    new LakePlants();
    new Campfire();
    new FootballPitch();
  }
}
