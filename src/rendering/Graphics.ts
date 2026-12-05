import { type ComputeNode, WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { MeshoptClusterizer } from "meshoptimizer/clusterizer";
import { SkinnedMesh, type Mesh } from "three";
import { float, texture } from "three/tsl";
import { FramePipeline } from "./FramePipeline";
import { atmosphere } from "./atmosphere/Atmosphere";
import { eventBus } from "../app/EventBus";
import { ComputeTask } from "./gpu/ComputeTask";
import {
  ComputeScheduler,
  type ComputeScheduleOptions,
} from "./gpu/ComputeScheduler";
import type { GpuResources } from "./gpu/GpuResources";
import type { Sizes } from "../app/Game";
import type { Rain } from "../world/rain/Rain";
import type { VSMCasterOptions } from "./vsm/casters/VSMCasters";
import { RevoLambertMaterial } from "./materials/RevoLambertMaterial";
import { RevoStandardMaterial } from "./materials/RevoStandardMaterial";

type CreateComputeTaskOptions = {
  label: string;
  init?: ComputeNode | ComputeNode[];
  update: ComputeNode | ComputeNode[];
  resources?: GpuResources;
};

export type MeshShadowOptions = VSMCasterOptions & {
  castsShadow?: boolean;
};

const getDefaultCaster = (mesh: Mesh): VSMCasterOptions | undefined => {
  const { material } = mesh;
  const isRevoMaterial =
    material instanceof RevoLambertMaterial ||
    material instanceof RevoStandardMaterial;
  if (!isRevoMaterial || material.transparent) return;
  if (
    mesh instanceof SkinnedMesh ||
    mesh.geometry.morphAttributes.position ||
    material.positionNode ||
    material.displacementMap ||
    material.maskNode ||
    material.alphaTestNode
  )
    return;
  if (material.alphaTest === 0) return {};
  const { map, alphaMap, opacity } = material;
  if (
    material.colorNode ||
    material.opacityNode ||
    material.vertexColors ||
    (map && map.channel !== 0) ||
    (alphaMap && alphaMap.channel !== 0)
  )
    return;
  const mapOpacity = map ? texture(map).a : float(1);
  const alphaMapOpacity = alphaMap ? texture(alphaMap).g : float(1);
  return { opacityNode: mapOpacity.mul(alphaMapOpacity).mul(opacity) };
};

export const rendererConfig = {
  resolutionScale: 0.75,
};

export class Graphics {
  renderer: WebGPURenderer;
  canvas: HTMLCanvasElement;
  private framePipeline!: FramePipeline;
  private sizes?: Sizes;
  private readonly onRendererDeviceLost: WebGPURenderer["onDeviceLost"];
  private readonly offResize: VoidFunction;
  private readonly computeScheduler: ComputeScheduler;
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
    this.computeScheduler = new ComputeScheduler(renderer);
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

  initFramePipeline() {
    this.framePipeline = new FramePipeline(
      this.renderer,
      this.computeScheduler,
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
    return atmosphere;
  }

  compileScenesOnceAsync() {
    return this.framePipeline.compileAsync();
  }

  prepareComputeTasks() {
    return this.computeScheduler.prepare();
  }

  createComputeTask<Outputs>(
    options: CreateComputeTaskOptions & { outputs: Outputs },
  ): ComputeTask<Outputs>;
  createComputeTask(options: CreateComputeTaskOptions): ComputeTask;
  createComputeTask<Outputs>(
    options: CreateComputeTaskOptions & { outputs?: Outputs },
  ) {
    return new ComputeTask({
      renderer: this.renderer,
      outputs: options.outputs,
      ...options,
    });
  }

  scheduleComputeTask(
    task: ComputeTask<unknown>,
    options: ComputeScheduleOptions,
  ) {
    return this.computeScheduler.register(task, options);
  }

  registerMesh(mesh: Mesh, { castsShadow, ...caster }: MeshShadowOptions = {}) {
    const defaults = castsShadow === false ? undefined : getDefaultCaster(mesh);
    const shouldCast = castsShadow ?? defaults !== undefined;
    if (shouldCast)
      this.vsmPass.registerCaster(mesh, { ...defaults, ...caster });
    let isRegistered = true;
    return () => {
      if (!isRegistered) return;
      isRegistered = false;
      if (shouldCast) this.vsmPass.unregisterCaster(mesh);
    };
  }

  setWaterSimulation(render: VoidFunction) {
    return this.framePipeline.setWaterSimulation(render);
  }

  setRain(rain: Rain) {
    return this.framePipeline.setRain(rain);
  }

  update(delta: number) {
    this.framePipeline.update(delta);
  }

  render() {
    this.framePipeline.render();
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.offResize();
    this.renderer.setAnimationLoop(null);
    this.renderer.onDeviceLost = this.onRendererDeviceLost;
    this.computeScheduler.dispose();
    this.framePipeline?.dispose();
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

export const graphics = new Graphics();
