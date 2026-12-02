import { MathUtils, Mesh } from "three";
import { InstancedBufferGeometry, PlaneGeometry } from "three/webgpu";
import { environment, graphics, pipelineWarmup, stage } from "../../../systems";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import { config as weatherConfig } from "../weatherConfig";
import { config, flakeConfig, uniforms } from "./snowConfig";
import { SnowCompute } from "./SnowCompute";
import { debugSnow } from "./snowDebug";
import { SnowMaterial } from "./SnowMaterial";

const {
  POOL_SIZE,
  HEAVY_RATE_IN_MILLIMETERS_PER_HOUR,
  AGGREGATION_START_WET_BULB_IN_CELSIUS,
  AGGREGATION_FULL_WET_BULB_IN_CELSIUS,
} = config;
const { FADE_SECONDS } = weatherConfig;

export class Snow {
  private compute = new SnowCompute();
  private computeTask: ComputeTask;
  private mesh: Mesh;
  private geometry = new InstancedBufferGeometry();
  private fadeSeconds = 0;

  constructor() {
    this.computeTask = graphics.createComputeTask({
      label: "Snow",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
    });
    const quad = new PlaneGeometry(1, 1);
    this.geometry.setIndex(quad.index);
    this.geometry.setAttribute("position", quad.getAttribute("position"));
    this.geometry.setAttribute("uv", quad.getAttribute("uv"));
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, new SnowMaterial(this.compute));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    stage.precipitationScene.add(this.mesh);
    this.computeTask.init();
    this.registerPrewarmTask();
    debugSnow();
  }

  private registerPrewarmTask() {
    pipelineWarmup.registerTask({
      prepare: async () => {
        this.mesh.visible = true;
        await this.computeTask.init();
        const { computeUpdate } = this.compute;
        await graphics.renderer.compileComputeAsync(computeUpdate);
        graphics.surfaceHeight.request();
      },
      restore: () => {
        this.mesh.visible = false;
      },
    });
  }

  update(delta: number, isSnowing: boolean, shownShare: number) {
    const remainingFade = Math.max(this.fadeSeconds - delta, 0);
    this.fadeSeconds = isSnowing ? FADE_SECONDS : remainingFade;
    const isVisible = this.fadeSeconds > 0;
    this.mesh.visible = isVisible;
    if (!isVisible) return false;

    if (isSnowing) {
      const rate = environment.precipitationRate;
      const rateShare = rate / HEAVY_RATE_IN_MILLIMETERS_PER_HOUR;
      const heavyShare = Math.min(rateShare, 1);
      const activeShare = heavyShare * shownShare;
      const requestedCount = flakeConfig.countAtHeavySnow * activeShare;
      const roundedCount = Math.ceil(requestedCount);
      const activeCount = Math.min(roundedCount, POOL_SIZE);
      this.geometry.instanceCount = activeCount;
      this.compute.setActiveCount(activeCount);
      uniforms.uAggregation.value = MathUtils.smoothstep(
        environment.wetBulbTemperatureInCelsius,
        AGGREGATION_START_WET_BULB_IN_CELSIUS,
        AGGREGATION_FULL_WET_BULB_IN_CELSIUS,
      );
    }
    this.computeTask.request();
    return true;
  }
}
