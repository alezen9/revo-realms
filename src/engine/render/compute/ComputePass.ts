import type { ComputeNode } from "three/webgpu";
import { renderDevice } from "../RenderDevice";

type ComputeTask = {
  name: string;
  isActive: boolean;
  initNodes: ComputeNode[];
  updateNodes: ComputeNode[];
};

export class ComputePass {
  private readonly tasks: ComputeTask[] = [];
  private readonly activeNodes: ComputeNode[] = [];

  add(task: ComputeTask) {
    for (const node of task.initNodes) node.name ||= `${task.name} init`;
    for (const node of task.updateNodes) node.name ||= task.name;
    this.tasks.push(task);
  }

  init() {
    const initNodes = this.tasks.flatMap((task) => task.initNodes);
    return renderDevice.renderer.computeAsync(initNodes);
  }

  render() {
    this.activeNodes.length = 0;
    for (const task of this.tasks)
      if (task.isActive) this.activeNodes.push(...task.updateNodes);
    renderDevice.renderer.compute(this.activeNodes);
  }
}

export const computePass = new ComputePass();
