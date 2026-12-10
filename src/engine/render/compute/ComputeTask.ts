import type { ComputeNode } from "three/webgpu";
import { renderDevice } from "../RenderDevice";

type ComputeTaskNodes = ComputeNode | ComputeNode[];

type ComputeTaskOptions = {
  label: string;
  init?: ComputeTaskNodes;
  update: ComputeTaskNodes;
};

export class ComputeTask {
  canUpdate: boolean;
  private initNodes?: ComputeTaskNodes;
  private updateNodes: ComputeTaskNodes;
  private initialization?: Promise<void>;

  constructor(options: ComputeTaskOptions) {
    const { label, init, update } = options;
    this.initNodes = init;
    this.updateNodes = update;
    this.canUpdate = !init;
    setNodeNames(init, `${label} init`);
    setNodeNames(update, label);
  }

  init() {
    this.initialization ??= this.runInit();
    return this.initialization;
  }

  update() {
    renderDevice.renderer.compute(this.updateNodes);
  }

  collectUpdateNodes(nodes: ComputeNode[]) {
    const { updateNodes } = this;
    if (Array.isArray(updateNodes)) nodes.push(...updateNodes);
    else nodes.push(updateNodes);
  }

  private async runInit() {
    if (!this.initNodes) return;
    await renderDevice.renderer.computeAsync(this.initNodes);
    this.canUpdate = true;
  }
}

const setNodeNames = (nodes: ComputeTaskNodes | undefined, name: string) => {
  for (const node of [nodes ?? []].flat()) {
    if (!node.name) node.name = name;
  }
};
