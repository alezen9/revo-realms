import { WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { eventBus } from "../../app/EventBus";
import type { Sizes } from "../../app/Game";

export const rendererConfig = {
  resolutionScale: 0.75,
};

export class RenderDevice {
  renderer: WebGPURenderer;
  canvas: HTMLCanvasElement;
  private sizes?: Sizes;
  private readonly onRendererDeviceLost: WebGPURenderer["onDeviceLost"];
  private readonly offResize: VoidFunction;
  private isDisposed = false;

  constructor() {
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

    this.offResize = eventBus.on("engine-render-target-resize", (sizes) => {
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

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.offResize();
    this.renderer.setAnimationLoop(null);
    this.renderer.onDeviceLost = this.onRendererDeviceLost;
    this.canvas.remove();
    this.renderer
      .dispose()
      .catch((error) => console.error("[renderer] Dispose failed.", error));
  }

  private onDeviceLost: WebGPURenderer["onDeviceLost"] = (info) => {
    this.onRendererDeviceLost(info);
    eventBus.emit("engine-device-lost");
  };
}

export const renderDevice = new RenderDevice();
