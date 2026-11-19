import { Box3, Mesh, Vector3 } from "three";
import type { State } from "../../Game";
import {
  assets,
  graphics,
  sound,
  stage,
  eventBus,
  landmarks,
  pipelineWarmup,
} from "../../systems";
import { debugWater } from "./waterDebug";
import { WaterMaterial } from "./WaterMaterial";
import { WaterRipples } from "./WaterRipples";

export class Water {
  private lakeSurface: Mesh;
  private ripples: WaterRipples;
  private playerVelocity = new Vector3();
  private unsubscribeAudioProgress?: VoidFunction;

  constructor() {
    const lakeSurface = assets.getMesh(
      "lake-surface",
      assets.resources.terrainModel,
    );
    this.lakeSurface = lakeSurface;

    const lakeBounds = new Box3().setFromObject(lakeSurface, true);
    this.ripples = new WaterRipples(lakeBounds);
    pipelineWarmup.registerTask({
      prepare: this.ripples.compileAsync,
      restore: () => {},
    });
    const material = new WaterMaterial(lakeSurface.matrixWorld, this.ripples);
    eventBus.on("engine-render-update", this.updateRipples);
    graphics.setWaterSimulation(this.ripples.render);
    lakeSurface.material = material;
    debugWater([material]);

    const { boundingSphere } = lakeSurface.geometry;
    if (!boundingSphere) throw new Error("Lake surface has no bounding sphere");
    boundingSphere.radius *= 0.75;

    stage.waterScene.add(lakeSurface);

    landmarks.register({
      name: "Lake",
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

  private updateRipples = ({ delta, player }: State) => {
    const { isInWater, position, radius } = player;
    const entrySpeed = player.consumeWaterEntrySpeed();
    if (isInWater) player.readLinearVelocity(this.playerVelocity);

    this.ripples.updateSource(
      delta,
      position,
      radius,
      this.playerVelocity,
      isInWater,
      entrySpeed,
    );
  };

  private attachLakeAudio() {
    this.lakeSurface.add(sound.lake);
    const { unsubscribeAudioProgress } = this;
    if (unsubscribeAudioProgress) unsubscribeAudioProgress();
    this.unsubscribeAudioProgress = undefined;
  }

  private onAudioProgress = (percentage: number) => {
    if (percentage !== 100) return;
    this.attachLakeAudio();
  };
}
