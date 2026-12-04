import type { ComputeNode, WebGPURenderer } from "three/webgpu";
import type { GpuResources } from "./GpuResources";

type ComputeTaskNodes = ComputeNode | ComputeNode[];

type ComputeTaskOptions<Outputs> = {
  label: string;
  renderer: WebGPURenderer;
  init?: ComputeTaskNodes;
  update: ComputeTaskNodes;
  outputs: Outputs;
  resources?: GpuResources;
};

const setNodeNames = (nodes: ComputeTaskNodes | undefined, name: string) => {
  if (!nodes) return;
  for (const node of [nodes].flat()) {
    if (!node.name) node.name = name;
  }
};

export class ComputeTask<Outputs = undefined> {
  readonly outputs: Outputs;
  readonly label: string;
  private renderer: WebGPURenderer;
  private initNodes?: ComputeTaskNodes;
  private updateNodes: ComputeTaskNodes;
  private initPromise?: Promise<boolean>;
  private hasInitialized: boolean;
  private hasFailed = false;
  private isDisposed = false;
  private readonly resources?: GpuResources;

  constructor(options: ComputeTaskOptions<Outputs>) {
    this.label = options.label;
    this.renderer = options.renderer;
    this.initNodes = options.init;
    this.updateNodes = options.update;
    this.outputs = options.outputs;
    this.resources = options.resources;
    this.hasInitialized = !options.init;
    setNodeNames(this.initNodes, `${this.label} init`);
    setNodeNames(this.updateNodes, this.label);
  }

  get canUpdate() {
    return (
      this.hasInitialized &&
      !this.initPromise &&
      !this.hasFailed &&
      !this.isDisposed
    );
  }

  init() {
    if (this.hasFailed || this.isDisposed) return Promise.resolve(false);
    if (this.hasInitialized) return Promise.resolve(true);
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.runInit();
    return this.initPromise;
  }

  update() {
    if (!this.canUpdate) return false;

    try {
      this.renderer.compute(this.updateNodes);
      return true;
    } catch (error) {
      this.hasFailed = true;
      console.error(`[${this.label}] compute update failed:`, error);
      return false;
    }
  }

  collectUpdateNodes(nodes: ComputeNode[]) {
    if (Array.isArray(this.updateNodes)) nodes.push(...this.updateNodes);
    else nodes.push(this.updateNodes);
  }

  private async runInit() {
    try {
      if (!this.initNodes) return true;
      await this.renderer.computeAsync(this.initNodes);
      if (this.isDisposed) return false;
      this.hasInitialized = true;
      return true;
    } catch (error) {
      if (this.isDisposed) return false;
      this.hasFailed = true;
      console.error(`[${this.label}] compute init failed:`, error);
      return false;
    } finally {
      this.initPromise = undefined;
    }
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    if (this.initPromise) {
      this.initPromise.then(this.disposeNodes);
      return;
    }
    this.disposeNodes();
  }

  private disposeNodes = () => {
    const nodes = new Set([this.initNodes ?? [], this.updateNodes].flat());
    for (const node of nodes) node.dispose();
    this.resources?.dispose();
  };
}
