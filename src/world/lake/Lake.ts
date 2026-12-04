import type { Sound } from "../../audio/Sound";
import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import type { Physics } from "../../physics/Physics";
import type { EventBus } from "../../app/EventBus";
import type { PipelineWarmup } from "../../rendering/PipelineWarmup";
import { FrogSpots } from "../FrogSpots";
import type { Landmarks } from "../Landmarks";
import type { Vector3 } from "three";
import { Water } from "../water/Water";
import { LakeRocks } from "../lakeRocks/LakeRocks";
import { Koi } from "../koi/Koi";
import { WaterLilies } from "../waterLilies/WaterLilies";
import { Frogs } from "../frog/Frogs";
import { LakePlants } from "../lakePlants/LakePlants";

type LakeDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
  eventBus: EventBus;
  pipelineWarmup: PipelineWarmup;
  landmarks: Landmarks;
  sound: Sound;
};

export class Lake {
  private readonly water;
  private readonly rocks: LakeRocks;
  private readonly plants: LakePlants;
  private readonly koi: Koi;
  private readonly lilies: WaterLilies;
  private readonly frogs: Frogs;

  constructor({
    assets,
    graphics,
    stage,
    debugPanel,
    physicsWorld,
    eventBus,
    pipelineWarmup,
    landmarks,
    sound,
  }: LakeDependencies) {
    const water = new Water({
      assets,
      graphics,
      stage,
      debugPanel,
      eventBus,
      pipelineWarmup,
      landmarks,
      sound,
    });
    this.water = water;
    const frogSpots = new FrogSpots();
    const dependencies = {
      assets,
      graphics,
      stage,
      debugPanel,
      physicsWorld,
      frogSpots,
    };
    this.rocks = new LakeRocks(dependencies);
    this.koi = new Koi(assets, graphics, stage, debugPanel);
    this.lilies = new WaterLilies(dependencies, water.ripples);
    this.frogs = new Frogs(dependencies, water);
    this.plants = new LakePlants(assets, graphics, stage, debugPanel);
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
