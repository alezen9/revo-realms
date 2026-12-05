import { WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { debounce } from "lodash-es";
import { eventBus } from "../../app/EventBus";

const MAX_DEVICE_PIXEL_RATIO = 1.5;
const RESIZE_DEBOUNCE_MS = 300;

export type Sizes = {
  width: number;
  height: number;
  dpr: number;
  aspect: number;
};

export const rendererConfig = {
  resolutionScale: 0.75,
};

export class RenderDevice {
  renderer: WebGPURenderer;
  canvas: HTMLCanvasElement;
  private sizes?: Sizes;
  private readonly onRendererDeviceLost: WebGPURenderer["onDeviceLost"];
  private readonly resizeObserver: ResizeObserver;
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

    this.resizeObserver = new ResizeObserver(this.onResizeDebounced);
  }

  applyResolution() {
    if (!this.sizes) return;
    const { width, height, dpr } = this.sizes;
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(dpr * rendererConfig.resolutionScale);
  }

  async init() {
    await Promise.all([this.renderer.init(), MeshoptClusterizer.ready]);
    this.resize();
    this.resizeObserver.observe(document.body);
  }

  get hasWebGpuBackend() {
    return this.renderer.backend instanceof WebGPUBackend;
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.stopResizing();
    this.renderer.setAnimationLoop(null);
    this.renderer.onDeviceLost = this.onRendererDeviceLost;
    this.canvas.remove();
    this.renderer
      .dispose()
      .catch((error) => console.error("[renderer] Dispose failed.", error));
  }

  private resize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio, MAX_DEVICE_PIXEL_RATIO);
    const sizes = { width, height, dpr, aspect: width / height };
    this.sizes = sizes;
    this.applyResolution();
    eventBus.emit("engine-render-target-resize", sizes);
  };

  private onResizeDebounced = debounce(this.resize, RESIZE_DEBOUNCE_MS);

  private stopResizing() {
    this.resizeObserver.disconnect();
    this.onResizeDebounced.cancel();
  }

  private onDeviceLost: WebGPURenderer["onDeviceLost"] = (info) => {
    this.onRendererDeviceLost(info);
    this.stopResizing();
    eventBus.emit("engine-device-lost");
  };
}

export const renderDevice = new RenderDevice();
