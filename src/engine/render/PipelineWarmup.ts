import { Object3D } from "three";
import { stage } from "./Stage";
import { computePass } from "./compute/ComputePass";
import { framePipeline } from "./FramePipeline";
import { renderDevice } from "./RenderDevice";

type StartupPrewarmResult = {
  completed: boolean;
  error?: unknown;
};

type FrustumCullState = {
  object: Object3D;
  frustumCulled: boolean;
};

type PrewarmTask = {
  prepare: () => void | Promise<void>;
  restore: () => void;
};

export class PipelineWarmup {
  private tasks: PrewarmTask[] = [];
  private frustumCullStates: FrustumCullState[] = [];

  registerTask(task: PrewarmTask) {
    this.tasks.push(task);
  }

  async runStartupPrewarmAsync(): Promise<StartupPrewarmResult> {
    await computePass.prepare();
    this.disableFrustumCulling();
    try {
      for (const task of this.tasks) await task.prepare();
      await framePipeline.warmup();
      if (renderDevice.hasLostDevice) return { completed: false };
      framePipeline.render();
      return { completed: true };
    } catch (error) {
      return { completed: false, error };
    } finally {
      this.restore();
    }
  }

  private disableFrustumCulling() {
    this.frustumCullStates = [];
    for (const scene of stage.scenes)
      scene.traverse((object) => {
        this.frustumCullStates.push({
          object,
          frustumCulled: object.frustumCulled,
        });
        object.frustumCulled = false;
      });
  }

  private restore() {
    for (const task of this.tasks) task.restore();
    for (const { object, frustumCulled } of this.frustumCullStates)
      object.frustumCulled = frustumCulled;
  }
}

export const pipelineWarmup = new PipelineWarmup();
