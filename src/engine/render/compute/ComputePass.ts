import type { ComputeNode } from "three/webgpu";
import type { ComputeTasks } from "./ComputeTask";
import { renderDevice } from "../RenderDevice";

type ComputeTaskSettings = {
  shouldUpdate?: () => boolean;
  beforeBatchDispatch?: VoidFunction;
  afterBatchDispatch?: VoidFunction;
};

export class ComputePass {
  private readonly tasks = new Map<ComputeTasks, ComputeTaskSettings>();
  private readonly nodes: ComputeNode[] = [];
  private readonly beforeBatchDispatchCallbacks: VoidFunction[] = [];
  private readonly afterBatchDispatchCallbacks: VoidFunction[] = [];

  add(task: ComputeTasks, options: ComputeTaskSettings = {}) {
    this.tasks.set(task, options);
  }

  async prepare() {
    const initializations: Promise<void>[] = [];
    for (const task of this.tasks.keys()) initializations.push(task.init());
    await Promise.all(initializations);
  }

  render() {
    const { nodes, beforeBatchDispatchCallbacks, afterBatchDispatchCallbacks } =
      this;
    nodes.length = 0;
    beforeBatchDispatchCallbacks.length = 0;
    afterBatchDispatchCallbacks.length = 0;

    for (const [
      task,
      { shouldUpdate, beforeBatchDispatch, afterBatchDispatch },
    ] of this.tasks) {
      if (!task.canUpdate || !task.updateNodes.length) continue;
      if (shouldUpdate && !shouldUpdate()) continue;

      nodes.push(...task.updateNodes);
      if (beforeBatchDispatch)
        beforeBatchDispatchCallbacks.push(beforeBatchDispatch);
      if (afterBatchDispatch)
        afterBatchDispatchCallbacks.push(afterBatchDispatch);
    }

    if (!nodes.length) return;

    for (const callback of beforeBatchDispatchCallbacks) callback();
    renderDevice.renderer.compute(nodes);
    for (const callback of afterBatchDispatchCallbacks) callback();
  }
}

export const computePass = new ComputePass();
