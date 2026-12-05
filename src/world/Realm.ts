import type { Sound } from "../audio/Sound";
import type { Wind } from "./Wind";
import type { DebugPanel } from "../tooling/debug/DebugPanel";
import type { Physics } from "../physics/Physics";
import type { EventBus } from "../app/EventBus";
import type { PipelineWarmup } from "../rendering/PipelineWarmup";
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
import { Rain } from "./rain/Rain";
import { LeviathanAxe } from "./landmarks/leviathanAxe/LeviathanAxe";
import { DragonSlayerSword } from "./landmarks/dragonSlayerSword/DragonSlayerSword";
import { Yoru } from "./landmarks/yoru/Yoru";
import { Zangetsu } from "./landmarks/zangetsu/Zangetsu";
import { GokuStatue } from "./landmarks/gokuStatue/GokuStatue";
import { Expedition33Flag } from "./landmarks/expedition33/Expedition33Flag";
import { Campfire } from "./landmarks/campfire/Campfire";
import { getAnchorPosition } from "./landmarks/placeAtAnchor";
import type { Player } from "./player/Player";
import type { Assets } from "../assets/Assets";
import type { Graphics } from "../rendering/Graphics";
import type { Stage } from "../rendering/scene/Stage";
import type { Landmarks } from "./Landmarks";

type RealmDependencies = {
  assets: Assets;
  graphics: Graphics;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
  eventBus: EventBus;
  pipelineWarmup: PipelineWarmup;
  landmarks: Landmarks;
  sound: Sound;
};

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

  constructor(
    {
      assets,
      graphics,
      wind,
      stage,
      debugPanel,
      physicsWorld,
      eventBus,
      pipelineWarmup,
      landmarks,
      sound,
    }: RealmDependencies,
    initialPosition: Vector3,
  ) {
    this.flowers = new Flowers({ assets, graphics, wind, stage, debugPanel });
    this.butterflies = new Butterflies(assets, graphics, stage, debugPanel);
    this.windParticles = new WindParticles({
      assets,
      graphics,
      wind,
      stage,
      debugPanel,
      pipelineWarmup,
    });
    this.windStreaks = new WindStreaks({
      assets,
      graphics,
      wind,
      stage,
      debugPanel,
      eventBus,
      pipelineWarmup,
    });
    this.dragonBalls = new DragonBalls(assets, graphics, stage, debugPanel);
    this.spruce = new SpruceTrees({
      assets,
      graphics,
      wind,
      stage,
      debugPanel,
      physicsWorld,
    });
    this.spruce.colliders.update(initialPosition);
    this.lake = new Lake({
      assets,
      graphics,
      stage,
      debugPanel,
      physicsWorld,
      eventBus,
      pipelineWarmup,
      landmarks,
      sound,
    });

    const grassLighting = new GrassLighting(graphics.atmosphere);
    this.terrain = new Terrain(
      {
        assets,
        stage,
        debugPanel,
        physicsWorld,
        atmosphere: graphics.atmosphere,
      },
      grassLighting,
    );
    this.grass = new Grass(
      { assets, graphics, wind, stage, debugPanel },
      initialPosition,
      grassLighting,
    );
    const rain = new Rain(
      { assets, graphics, wind, debugPanel },
      graphics.mainSceneDepthNode,
      graphics.mainSceneWaterNode,
      this.lake.surfaceHeight,
    );
    graphics.setRain(rain);
    new FootballPitch(landmarks);
    const campfire = getAnchorPosition(assets, "campfire");
    const ironReach = getAnchorPosition(assets, "dragon-slayer");
    const statue = getAnchorPosition(assets, "goku-statue");
    const flag = getAnchorPosition(assets, "expedition-33-flag");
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

    const landmarkDependencies = {
      assets,
      graphics,
      stage,
      debugPanel,
      physicsWorld,
    };
    this.flag = new Expedition33Flag({ ...landmarkDependencies, wind });
    this.landmarkProps = [
      new Campfire(landmarkDependencies),
      new LeviathanAxe(landmarkDependencies),
      new DragonSlayerSword(landmarkDependencies),
      new Yoru(landmarkDependencies),
      new Zangetsu(landmarkDependencies),
      new GokuStatue(landmarkDependencies),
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
