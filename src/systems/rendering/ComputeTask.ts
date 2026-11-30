import type { ComputeNode, WebGPURenderer } from "three/webgpu";

type ComputeTaskNodes = ComputeNode | ComputeNode[];

type ComputeTaskOptions = {
  label: string;
  renderer: WebGPURenderer;
  init?: ComputeTaskNodes;
  update: ComputeTaskNodes;
};

const setNodeNames = (nodes: ComputeTaskNodes | undefined, name: string) => {
  if (!nodes) return;
  for (const node of [nodes].flat()) {
    if (!node.name) node.name = name;
  }
};

export class ComputeTask {
  private label: string;
  private renderer: WebGPURenderer;
  private initNodes?: ComputeTaskNodes;
  readonly updateNodes: ComputeNode[];
  private initPromise?: Promise<boolean>;
  private hasInitialized: boolean;
  private onUpdated?: VoidFunction;
  isRequested = false;

  constructor(options: ComputeTaskOptions) {
    this.label = options.label;
    this.renderer = options.renderer;
    this.initNodes = options.init;
    this.updateNodes = [options.update].flat();
    this.hasInitialized = !options.init;
    setNodeNames(this.initNodes, `${this.label} init`);
    setNodeNames(this.updateNodes, this.label);
  }

  get canUpdate() {
    return this.hasInitialized && !this.initPromise;
  }

  init() {
    if (this.hasInitialized) return Promise.resolve(true);
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.runInit();
    return this.initPromise;
  }

  request(onUpdated?: VoidFunction) {
    if (!this.canUpdate) return;
    this.isRequested = true;
    this.onUpdated = onUpdated;
  }

  completeRequest() {
    const { onUpdated } = this;
    this.isRequested = false;
    this.onUpdated = undefined;
    onUpdated?.();
  }

  update() {
    if (!this.canUpdate) return false;

    try {
      this.renderer.compute(this.updateNodes);
      return true;
    } catch (error) {
      console.error(`[${this.label}] compute update failed:`, error);
      return false;
    }
  }

  private async runInit() {
    try {
      if (!this.initNodes) return true;
      await this.renderer.computeAsync(this.initNodes);
      this.hasInitialized = true;
      return true;
    } catch (error) {
      console.error(`[${this.label}] compute init failed:`, error);
      return false;
    } finally {
      this.initPromise = undefined;
    }
  }
}
