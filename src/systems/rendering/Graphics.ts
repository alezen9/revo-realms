import {
  type ComputeNode,
  type Node,
  WebGPUBackend,
  WebGPURenderer,
} from "three/webgpu";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { FramePipeline } from "./FramePipeline";
import type { VSMDependencies } from "../vsm/VSMPass";
import { type DebugPanel } from "../debug/DebugPanel";
import { type EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";
import { ComputeTask } from "./ComputeTask";
import type { Sizes } from "../../Game";

type CreateComputeTaskOptions = {
  label: string;
  init?: ComputeNode | ComputeNode[];
  update: ComputeNode | ComputeNode[];
};

export const rendererConfig = {
  resolutionScale: 0.75,
};

export class Graphics {
  renderer: WebGPURenderer;
  canvas: HTMLCanvasElement;
  private stage: Stage;
  private debugPanel: DebugPanel;
  private eventBus: EventBus;
  private framePipeline!: FramePipeline;
  private renderWaterSimulation?: VoidFunction;
  private computeTasks: ComputeTask[] = [];
  private requestedTasks: ComputeTask[] = [];
  private requestedNodes: ComputeNode[] = [];
  private sizes?: Sizes;
  private onRendererDeviceLost: WebGPURenderer["onDeviceLost"];

  constructor(stage: Stage, debugPanel: DebugPanel, eventBus: EventBus) {
    this.stage = stage;
    this.debugPanel = debugPanel;
    this.eventBus = eventBus;
    const canvas = document.createElement("canvas");
    canvas.classList.add("revo-realms");
    document.body.appendChild(canvas);
    this.canvas = canvas;

    const renderer = new WebGPURenderer({
      canvas,
      antialias: false,
      trackTimestamp: false,
      powerPreference: "high-performance",
      stencil: false,
      depth: false,
    });
    renderer.setClearColor(0x000000, 0);

    this.renderer = renderer;
    this.onRendererDeviceLost = renderer.onDeviceLost.bind(renderer);
    renderer.onDeviceLost = this.onDeviceLost;

    this.eventBus.on("engine-render-target-resize", (sizes) => {
      this.sizes = sizes;
      this.applyResolution();
    });
  }

  applyResolution() {
    if (!this.sizes) return;
    const { width, height, dpr } = this.sizes;
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(dpr * rendererConfig.resolutionScale);
  }

  async init() {
    await Promise.all([this.renderer.init(), MeshoptClusterizer.ready]);
  }

  get hasWebGpuBackend() {
    return this.renderer.backend instanceof WebGPUBackend;
  }

  initFramePipeline(vsmDependencies: VSMDependencies) {
    this.framePipeline = new FramePipeline(
      this.renderer,
      this.stage,
      this.eventBus,
      this.debugPanel,
      vsmDependencies,
    );
  }

  sampleMainSceneColor(uv: Node<"vec2">) {
    return this.framePipeline.sampleMainSceneColor(uv);
  }

  get mainSceneDepthNode() {
    return this.framePipeline.mainSceneDepthNode;
  }

  get surfaceHeight() {
    return this.framePipeline.surfaceHeightPass;
  }

  get cloudShadow() {
    return this.framePipeline.cloudShadowPass;
  }

  get sky() {
    return this.framePipeline.skyPass;
  }

  get vsmPass() {
    return this.framePipeline.vsmPass;
  }

  compileScenesOnceAsync() {
    return this.framePipeline.compileAsync();
  }

  createComputeTask(options: CreateComputeTaskOptions) {
    const computeTask = new ComputeTask({
      renderer: this.renderer,
      ...options,
    });
    this.computeTasks.push(computeTask);
    return computeTask;
  }

  setWaterSimulation(render: VoidFunction) {
    this.renderWaterSimulation = render;
  }

  render() {
    this.renderWaterSimulation?.();
    this.dispatchRequestedComputes();
    this.framePipeline.render();
  }

  private dispatchRequestedComputes() {
    const { requestedTasks, requestedNodes } = this;
    requestedTasks.length = 0;
    requestedNodes.length = 0;
    for (const computeTask of this.computeTasks) {
      if (!computeTask.isRequested) continue;
      requestedTasks.push(computeTask);
      requestedNodes.push(...computeTask.updateNodes);
    }
    if (requestedNodes.length === 0) return;

    try {
      this.renderer.compute(requestedNodes);
    } catch (error) {
      console.error("[Pre-render computes] dispatch failed:", error);
      return;
    }
    for (const computeTask of requestedTasks) computeTask.completeRequest();
  }

  private onDeviceLost: WebGPURenderer["onDeviceLost"] = (info) => {
    this.onRendererDeviceLost(info);
    this.eventBus.emit("engine-device-lost");
  };
}
