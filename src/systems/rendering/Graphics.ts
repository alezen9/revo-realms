import { type ComputeNode, WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { FramePipeline } from "./FramePipeline";
import type { VSMDependencies } from "../vsm/VSMPass";
import type { Atmosphere } from "../atmosphere/Atmosphere";
import { type DebugPanel } from "../debug/DebugPanel";
import { type EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";
import { ComputeTask } from "./ComputeTask";
import type { Sizes } from "../../Game";
import type { Rain } from "../../entities/rain/Rain";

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

  initFramePipeline(vsmDependencies: VSMDependencies, atmosphere: Atmosphere) {
    this.framePipeline = new FramePipeline(
      this.renderer,
      this.stage,
      this.eventBus,
      this.debugPanel,
      vsmDependencies,
      atmosphere,
    );
  }

  get mainSceneColorNode() {
    return this.framePipeline.mainSceneColorNode;
  }

  get mainSceneDepthNode() {
    return this.framePipeline.mainSceneDepthNode;
  }

  get mainSceneWaterNode() {
    return this.framePipeline.mainSceneWaterNode;
  }

  get vsmPass() {
    return this.framePipeline.vsmPass;
  }

  get atmosphere() {
    return this.framePipeline.atmosphere;
  }

  compileScenesOnceAsync() {
    return this.framePipeline.compileAsync();
  }

  createComputeTask(options: CreateComputeTaskOptions) {
    return new ComputeTask({
      renderer: this.renderer,
      ...options,
    });
  }

  setWaterSimulation(render: VoidFunction) {
    this.framePipeline.setWaterSimulation(render);
  }

  setRain(rain: Rain) {
    this.framePipeline.setRain(rain);
  }

  render() {
    this.framePipeline.render();
  }

  private onDeviceLost: WebGPURenderer["onDeviceLost"] = (info) => {
    this.onRendererDeviceLost(info);
    this.eventBus.emit("engine-device-lost");
  };
}
