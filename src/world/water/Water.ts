import type { Sound } from "../../audio/Sound";
import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugFolder, DebugPanel } from "../../tooling/debug/DebugPanel";
import type { EventBus } from "../../app/EventBus";
import type { PipelineWarmup } from "../../rendering/PipelineWarmup";
import type { Landmarks } from "../Landmarks";
import { Box3, Mesh, type Vector3 } from "three";

import { uniforms } from "./waterConfig";
import { debugWater } from "./waterDebug";
import { WaterMaterial } from "./WaterMaterial";
import { WaterRipples } from "./WaterRipples";

type WaterDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  eventBus: EventBus;
  pipelineWarmup: PipelineWarmup;
  landmarks: Landmarks;
  sound: Sound;
};

export class Water {
  private lakeSurface: Mesh;
  readonly ripples: WaterRipples;
  readonly surfaceHeight: number;
  private readonly material: WaterMaterial;
  private readonly debugFolder: DebugFolder;
  private readonly stopSimulation: VoidFunction;
  private unsubscribeAudioProgress?: VoidFunction;

  private readonly sound: Sound;

  constructor({
    assets,
    graphics,
    stage,
    debugPanel,
    eventBus,
    pipelineWarmup,
    landmarks,
    sound,
  }: WaterDependencies) {
    this.sound = sound;

    const lakeSurface = assets.getMesh(
      "lake-surface",
      assets.resources.terrainModel,
    );
    this.lakeSurface = lakeSurface;

    const lakeBounds = new Box3().setFromObject(lakeSurface, true);
    this.surfaceHeight = lakeBounds.min.y;
    this.ripples = new WaterRipples(assets, graphics, lakeBounds);
    pipelineWarmup.registerTask({
      prepare: this.ripples.compileAsync,
      restore: () => {},
    });
    this.material = new WaterMaterial(
      assets,
      graphics,
      lakeSurface.matrixWorld,
      this.ripples,
    );
    this.stopSimulation = graphics.setWaterSimulation(this.ripples.render);
    lakeSurface.material = this.material;
    this.debugFolder = debugWater(debugPanel);

    const { boundingSphere } = lakeSurface.geometry;
    if (!boundingSphere) throw new Error("Lake surface has no bounding sphere");
    boundingSphere.radius *= 0.75;

    stage.waterScene.add(lakeSurface);

    landmarks.register({
      name: "Reedmere",
      icon: "water",
      position: lakeSurface.position,
      arrivalRadius: 90,
    });

    if (sound.isReady) this.attachLakeAudio();
    else
      this.unsubscribeAudioProgress = eventBus.on(
        "engine-loading-audio-progress",
        this.onAudioProgress,
      );
  }

  dispose() {
    this.unsubscribeAudioProgress?.();
    if (this.sound.isReady) this.sound.lake.removeFromParent();
    this.debugFolder.dispose();
    this.stopSimulation();
    this.lakeSurface.removeFromParent();
    this.material.dispose();
    this.ripples.dispose();
  }

  update(
    delta: number,
    playerPosition: Vector3,
    playerRadius: number,
    isInWater: boolean,
  ) {
    uniforms.uPlayerPosition.value.copy(playerPosition);
    uniforms.uPlayerRadius.value = playerRadius;
    this.ripples.trackPlayer(delta, isInWater);
  }

  private attachLakeAudio() {
    this.lakeSurface.add(this.sound.lake);
    const { unsubscribeAudioProgress } = this;
    if (unsubscribeAudioProgress) unsubscribeAudioProgress();
    this.unsubscribeAudioProgress = undefined;
  }

  private onAudioProgress = (percentage: number) => {
    if (percentage !== 100) return;
    this.attachLakeAudio();
  };
}
