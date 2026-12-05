import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugFolder, DebugPanel } from "../../tooling/debug/DebugPanel";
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
  pipelineWarmup: PipelineWarmup;
  landmarks: Landmarks;
};

export class Water {
  private lakeSurface: Mesh;
  readonly ripples: WaterRipples;
  readonly surfaceHeight: number;
  private readonly material: WaterMaterial;
  private readonly debugFolder: DebugFolder;
  private readonly stopSimulation: VoidFunction;

  constructor({
    assets,
    graphics,
    stage,
    debugPanel,
    pipelineWarmup,
    landmarks,
  }: WaterDependencies) {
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
    this.stopSimulation = graphics.setPass(
      "water-ripples",
      this.ripples,
      this.ripples.getIsRippling,
    );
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
  }

  dispose() {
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
}
