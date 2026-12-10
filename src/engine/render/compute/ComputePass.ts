import type { ComputeNode } from "three/webgpu";
import type { ComputeTask } from "./ComputeTask";
import { renderDevice } from "../RenderDevice";

const COMPUTE_PHASES = ["terrain", "simulation", "visibility"] as const;

type ComputePhase = (typeof COMPUTE_PHASES)[number];
export type ComputeScheduleOptions = {
  phase: ComputePhase;
  shouldUpdate?: () => boolean;
  afterUpdate?: VoidFunction;
};
type ComputeTaskSettings = Omit<ComputeScheduleOptions, "phase">;

export class ComputePass {
  private readonly phases: Record<
    ComputePhase,
    Map<ComputeTask, ComputeTaskSettings>
  > = {
    terrain: new Map(),
    simulation: new Map(),
    visibility: new Map(),
  };
  private readonly nodes: ComputeNode[] = [];
  private readonly completions: VoidFunction[] = [];

  add(task: ComputeTask, { phase, ...options }: ComputeScheduleOptions) {
    const tasks = this.phases[phase];
    tasks.set(task, options);
  }

  async prepare() {
    const initializations: Promise<void>[] = [];
    for (const phase of COMPUTE_PHASES) {
      for (const task of this.phases[phase].keys())
        initializations.push(task.init());
    }
    await Promise.all(initializations);
  }

  render() {
    for (const phase of COMPUTE_PHASES) this.renderPhase(this.phases[phase]);
  }

  private renderPhase(tasks: Map<ComputeTask, ComputeTaskSettings>) {
    const { nodes, completions } = this;
    nodes.length = 0;
    completions.length = 0;
    for (const [task, { shouldUpdate, afterUpdate }] of tasks) {
      if (!task.canUpdate) continue;
      if (shouldUpdate && !shouldUpdate()) continue;
      task.collectUpdateNodes(nodes);
      if (afterUpdate) completions.push(afterUpdate);
    }
    if (nodes.length)
      renderDevice.renderer.compute(nodes.length === 1 ? nodes[0] : nodes);
    for (const complete of completions) complete();
  }
}

export const computePass = new ComputePass();
