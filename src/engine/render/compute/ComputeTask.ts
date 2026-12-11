import type { ComputeNode } from "three/webgpu";
import { renderDevice } from "../RenderDevice";

export abstract class ComputeTasks {
  readonly initNodes: ComputeNode[] = [];
  abstract readonly updateNodes: ComputeNode[];
  private initialization?: Promise<void>;
  private isInitialized = false;

  constructor(private readonly label: string) {}

  get canUpdate() {
    return !this.initNodes.length || this.isInitialized;
  }

  init = () => {
    this.initialization ??= this.initialize();
    return this.initialization;
  };

  update = () => {
    renderDevice.renderer.compute(this.updateNodes);
  };

  private initialize = async () => {
    for (const node of this.initNodes)
      if (!node.name) node.name = `${this.label} init`;
    for (const node of this.updateNodes) if (!node.name) node.name = this.label;

    if (this.initNodes.length)
      await renderDevice.renderer.computeAsync(this.initNodes);

    this.isInitialized = true;
  };
}
