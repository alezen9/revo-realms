import { ColorManagement, Vector2 } from "three";
import { WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { debounce } from "lodash-es";
import { debugPanel } from "../debug/DebugPanel";
import { eventBus } from "../events/EventBus";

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
  readonly sizeInPixels = new Vector2();
  hasLostDevice = false;
  private sizes?: Sizes;
  private readonly onRendererDeviceLost: WebGPURenderer["onDeviceLost"];
  private readonly resizeObserver: ResizeObserver;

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
    renderer.outputColorSpace = ColorManagement.workingColorSpace;

    this.renderer = renderer;
    this.onRendererDeviceLost = renderer.onDeviceLost.bind(renderer);
    renderer.onDeviceLost = this.onDeviceLost;

    this.resizeObserver = new ResizeObserver(this.onResizeDebounced);
    this.debug();
  }

  applyResolution() {
    if (!this.sizes) return;
    const { width, height, dpr } = this.sizes;
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(dpr * rendererConfig.resolutionScale);
    this.renderer.getDrawingBufferSize(this.sizeInPixels);
  }

  async init() {
    await Promise.all([this.renderer.init(), MeshoptClusterizer.ready]);
    if (this.hasLostDevice) return false;
    this.resize();
    this.resizeObserver.observe(document.body);
    return true;
  }

  get hasWebGpuBackend() {
    return this.renderer.backend instanceof WebGPUBackend;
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
    this.hasLostDevice = true;
    this.onRendererDeviceLost(info);
    this.stopResizing();
    this.renderer.setAnimationLoop(null);
    eventBus.emit("engine-loading-failed", {
      headline: "Graphics device lost",
      hint: "Reload the page to try again.",
    });
  };

  private debug() {
    debugPanel.engine
      .addBinding(rendererConfig, "resolutionScale", {
        label: "Resolution scale",
        min: 0.4,
        max: 1,
        step: 0.05,
      })
      .on("change", () => this.applyResolution());
  }
}

export const renderDevice = new RenderDevice();
