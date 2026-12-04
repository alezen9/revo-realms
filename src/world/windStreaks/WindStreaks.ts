import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Wind } from "../Wind";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import type { EventBus } from "../../app/EventBus";
import type { PipelineWarmup } from "../../rendering/PipelineWarmup";
import { InstancedMesh, PlaneGeometry, type Vector3 } from "three/webgpu";
import type { ComputeTask } from "../../rendering/gpu/ComputeTask";

import { config, uniforms } from "./windStreaksConfig";
import { WindStreaksCompute } from "./WindStreaksCompute";
import { debugWindStreaks } from "./windStreaksDebug";
import { WindStreaksMaterial } from "./WindStreaksMaterial";

const { SEGMENT_COUNT, STREAK_COUNT, MAX_UPDATE_DELTA } = config;

type WindStreaksDependencies = {
  assets: Assets;
  graphics: Graphics;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
  eventBus: EventBus;
  pipelineWarmup: PipelineWarmup;
};

export class WindStreaks {
  private streaksCompute;
  private material;
  private computeTask: ComputeTask;
  private mesh: InstancedMesh;
  private elapsedSinceUpdate = 0;
  private isResetPending = false;
  private isDispatchPending = false;
  private readonly wind: Wind;
  private readonly pipelineWarmup: PipelineWarmup;

  constructor({
    assets,
    graphics,
    wind,
    stage,
    debugPanel,
    eventBus,
    pipelineWarmup,
  }: WindStreaksDependencies) {
    this.wind = wind;
    this.pipelineWarmup = pipelineWarmup;

    this.streaksCompute = new WindStreaksCompute(assets, wind);
    this.material = new WindStreaksMaterial(wind, this.streaksCompute);

    this.computeTask = graphics.createComputeTask({
      label: "WindStreaks",
      init: this.streaksCompute.computeUpdate,
      update: this.streaksCompute.computeUpdate,
    });
    this.mesh = this.createMesh();
    stage.mainScene.add(this.mesh);
    graphics.scheduleComputeTask(this.computeTask, {
      phase: "simulation",
      shouldUpdate: this.shouldDispatch,
      afterUpdate: this.finishUpdate,
    });
    this.registerPrewarmTask();
    eventBus.on("game-wind-start", this.onWindStart);
    debugWindStreaks(debugPanel);
  }

  private createMesh() {
    const mesh = new InstancedMesh(
      new PlaneGeometry(1, 1, 1, SEGMENT_COUNT),
      this.material,
      STREAK_COUNT,
    );
    mesh.visible = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  private registerPrewarmTask() {
    this.pipelineWarmup.registerTask({
      prepare: async () => {
        this.mesh.visible = true;
        await this.computeTask.init();
        this.computeTask.update();
      },
      restore: () => {
        this.mesh.visible = false;
        uniforms.uReset.value = 0;
      },
    });
  }

  private onWindStart = () => {
    this.isResetPending = true;
  };

  update(delta: number, playerPosition: Vector3) {
    uniforms.uPlayerPosition.value.copy(playerPosition);

    const isWindActive = this.wind.uIntensityDirectional.value > 0;
    this.mesh.visible = isWindActive;
    if (!isWindActive && !this.isResetPending) {
      this.elapsedSinceUpdate = 0;
      return;
    }

    this.elapsedSinceUpdate = Math.min(
      this.elapsedSinceUpdate + delta,
      MAX_UPDATE_DELTA,
    );
    this.updateStreaks();
  }

  private updateStreaks() {
    if (!this.computeTask.canUpdate) return;

    uniforms.uDelta.value = this.elapsedSinceUpdate;
    uniforms.uReset.value = Number(this.isResetPending);

    this.isDispatchPending = true;
  }

  private shouldDispatch = () => this.isDispatchPending;

  private finishUpdate = () => {
    this.isDispatchPending = false;

    this.elapsedSinceUpdate = 0;
    this.isResetPending = false;
    uniforms.uReset.value = 0;
  };
}
