import type { ComputeNode } from "three/webgpu";
import type { ComputeTask } from "../gpu/ComputeTask";
import { renderDevice } from "../RenderDevice";

const COMPUTE_PHASES = ["terrain", "simulation", "visibility"] as const;

type ComputePhase = (typeof COMPUTE_PHASES)[number];
export type ComputeScheduleOptions = {
  phase: ComputePhase;
  shouldUpdate?: () => boolean;
  afterUpdate?: VoidFunction;
};

export class ComputePass {
  private readonly phases: Record<
    ComputePhase,
    Map<ComputeTask<unknown>, Omit<ComputeScheduleOptions, "phase">>
  > = {
    terrain: new Map(),
    simulation: new Map(),
    visibility: new Map(),
  };
  private readonly nodes: ComputeNode[] = [];
  private readonly completions: VoidFunction[] = [];

  add(
    task: ComputeTask<unknown>,
    { phase, ...options }: ComputeScheduleOptions,
  ) {
    for (const name of COMPUTE_PHASES)
      if (this.phases[name].has(task))
        throw new Error("Compute task already scheduled");
    const tasks = this.phases[phase];
    tasks.set(task, options);
    task.init();
    return () => {
      if (tasks.delete(task)) task.dispose();
    };
  }

  async prepare() {
    for (const phase of COMPUTE_PHASES) {
      for (const task of this.phases[phase].keys()) {
        if (!(await task.init()))
          throw new Error(
            `Required compute failed to initialize: ${task.label}`,
          );
      }
    }
  }

  render() {
    const { nodes, completions } = this;
    for (const phase of COMPUTE_PHASES) {
      nodes.length = 0;
      completions.length = 0;
      for (const [task, { shouldUpdate, afterUpdate }] of this.phases[phase]) {
        if (!task.canUpdate || (shouldUpdate && !shouldUpdate())) continue;
        task.collectUpdateNodes(nodes);
        if (afterUpdate) completions.push(afterUpdate);
      }
      if (nodes.length)
        renderDevice.renderer.compute(nodes.length === 1 ? nodes[0] : nodes);
      for (const complete of completions) complete();
    }
    nodes.length = 0;
    completions.length = 0;
  }

  dispose() {
    for (const phase of COMPUTE_PHASES) {
      const tasks = this.phases[phase];
      for (const task of tasks.keys()) task.dispose();
      tasks.clear();
    }
  }
}

export const computePass = new ComputePass();
