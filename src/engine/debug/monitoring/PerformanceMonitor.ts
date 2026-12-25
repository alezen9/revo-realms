import type { Agrimensor, PassKind } from "agrimensor";
import { fixedStep } from "../../time/FixedStep";
import { frameCadence } from "../../time/FrameCadence";
import { eventBus } from "../../events/EventBus";
import type {
  DeviceGpuPassMetrics,
  DeviceGpuMetrics,
  DeviceMetrics,
  GrassMonitoringStats,
  MonitoringSnapshot,
  ShadowPageStats,
} from "./monitoringTypes";
import { ThreeMonitoringAdapter } from "./ThreeMonitoringAdapter";
import { TOOLING_FLAGS } from "../toolingFlags";
import { renderDevice } from "../../render/RenderDevice";

const SNAPSHOT_INTERVAL_MS = 1_000;
const LARGEST_RESOURCE_COUNT = 5;

type GrassProvider = () => Promise<GrassMonitoringStats | undefined>;

type PassDurationAccumulator = {
  kind: PassKind;
  label: string;
  sumMs: number;
  count: number;
};

type DeviceAccumulator = {
  renderPassCount: number;
  computePassCount: number;
  gpuExecutionSum: number;
  gpuRenderSum: number;
  gpuComputeSum: number;
  gpuGapSum: number;
  gpuExecutionCount: number;
  drawCallCount: number;
  passDurations: Map<string, PassDurationAccumulator>;
};

const createAccumulator = (): DeviceAccumulator => ({
  renderPassCount: 0,
  computePassCount: 0,
  gpuExecutionSum: 0,
  gpuRenderSum: 0,
  gpuComputeSum: 0,
  gpuGapSum: 0,
  gpuExecutionCount: 0,
  drawCallCount: 0,
  passDurations: new Map(),
});

export class PerformanceMonitor {
  private agrimensor?: Agrimensor;
  private lastSnapshotUpdate = performance.now();
  private lastRenderSampleTime = 0;
  private frameCount = 0;
  private missedFrames = 0;
  private physicsStepCount = 0;
  private physicsMaxSteps = 0;
  private physicsCatchUpSteps = 0;
  private device = createAccumulator();
  private lastDeviceFrameNumber = 0;
  private lastGpuFrameNumber = 0;
  private grassProvider?: GrassProvider;
  private grassStats: GrassMonitoringStats | null = null;
  private shadowPages: ShadowPageStats | null = null;
  private isGrassPending = false;
  readonly isEnabled = TOOLING_FLAGS.monitoring;

  setGrassProvider(provider: GrassProvider) {
    this.grassProvider = provider;
  }

  samplePhysics() {
    if (!this.isEnabled) return;

    const steps = fixedStep.pendingSteps;
    this.physicsStepCount += steps;
    this.physicsMaxSteps = Math.max(this.physicsMaxSteps, steps);
    this.physicsCatchUpSteps += Math.max(0, steps - 1);
  }

  async initAsync() {
    if (!this.isEnabled) return;

    const { renderer } = renderDevice;
    const { backend } = renderer;
    const device = "device" in backend && backend.device;
    if (!(device instanceof GPUDevice)) {
      console.warn(
        "[agrimensor] no WebGPU device on the backend; not attached",
      );
      return;
    }

    const { attach } = await import("agrimensor");
    const threeAdapter = new ThreeMonitoringAdapter(renderer);
    const options = {
      trackPassTimings: true,
      resolvePassLabel: threeAdapter.resolvePassLabel,
    };

    this.agrimensor = attach(device, options);
    window.setInterval(this.onSnapshotInterval, SNAPSHOT_INTERVAL_MS);
  }

  sampleRender(
    renderTimestamp: DOMHighResTimeStamp,
    shadowPages: ShadowPageStats,
  ) {
    const { agrimensor } = this;
    if (!agrimensor) return;

    this.shadowPages = shadowPages;
    agrimensor.beginRenderFrame();
    this.frameCount++;

    if (this.lastRenderSampleTime > 0) {
      const frameIntervalMs = renderTimestamp - this.lastRenderSampleTime;
      const elapsedRefreshPeriods = Math.max(
        1,
        Math.round((frameIntervalMs * frameCadence.effectiveFps) / 1000),
      );
      this.missedFrames += elapsedRefreshPeriods - 1;
    }
    this.lastRenderSampleTime = renderTimestamp;

    this.accumulateDevice(agrimensor);
  }

  private accumulateDevice(agrimensor: Agrimensor) {
    const { frame, gpu } = agrimensor.snapshot();
    if (!frame) return;

    const { device } = this;

    if (frame.renderedFrameCount > this.lastDeviceFrameNumber) {
      this.lastDeviceFrameNumber = frame.renderedFrameCount;
      device.renderPassCount = Math.max(
        device.renderPassCount,
        frame.renderPassCount,
      );
      device.computePassCount = Math.max(
        device.computePassCount,
        frame.computePassCount,
      );
      device.drawCallCount = frame.drawCallCount;
    }

    if (!gpu) return;

    const gpuFrameNumber =
      frame.renderedFrameCount + 1 - gpu.resultLagFrameCount;
    if (gpuFrameNumber <= this.lastGpuFrameNumber) return;
    this.lastGpuFrameNumber = gpuFrameNumber;

    device.gpuExecutionSum += gpu.submittedRenderAndComputePassExecutionInMs;
    device.gpuRenderSum += gpu.submittedRenderPassDurationSumInMs;
    device.gpuComputeSum += gpu.submittedComputePassDurationSumInMs;
    device.gpuGapSum += gpu.submittedRenderAndComputePassGapSumInMs;
    device.gpuExecutionCount++;

    const { passTimings } = gpu;
    if (!passTimings) return;
    for (const pass of passTimings) {
      const key = `${pass.kind}:${pass.label}`;
      const current = device.passDurations.get(key);
      if (current) {
        current.sumMs += pass.durationInMs;
        current.count++;
        continue;
      }
      device.passDurations.set(key, {
        kind: pass.kind,
        label: pass.label,
        sumMs: pass.durationInMs,
        count: 1,
      });
    }
  }

  private onSnapshotInterval = () => {
    this.refreshGrassStats();
    this.emitSnapshot();
  };

  private async refreshGrassStats() {
    if (!this.grassProvider || this.isGrassPending) return;

    this.isGrassPending = true;
    try {
      this.grassStats = (await this.grassProvider()) ?? null;
    } catch (error) {
      console.error("[Monitoring] grass provider failed:", error);
    } finally {
      this.isGrassPending = false;
    }
  }

  private buildSlowestPasses(accumulator: DeviceAccumulator) {
    const passes: DeviceGpuPassMetrics[] = [];
    for (const pass of accumulator.passDurations.values()) {
      passes.push({
        kind: pass.kind,
        label: pass.label,
        averageMs: pass.sumMs / pass.count,
      });
    }
    passes.sort((a, b) => b.averageMs - a.averageMs);
    return passes.slice(0, 4);
  }

  private buildDeviceMetrics(): DeviceMetrics | null {
    const agrimensor = this.agrimensor;
    if (!agrimensor) return null;

    const { resources } = agrimensor.snapshot();
    const accumulator = this.device;

    let gpu: DeviceGpuMetrics | null = null;
    if (accumulator.gpuExecutionCount > 0) {
      const grassPass = accumulator.passDurations.get("compute:Grass");
      let grassComputeAverageMs: number | null = null;
      if (grassPass) grassComputeAverageMs = grassPass.sumMs / grassPass.count;
      gpu = {
        averageMs: accumulator.gpuExecutionSum / accumulator.gpuExecutionCount,
        renderAverageMs:
          accumulator.gpuRenderSum / accumulator.gpuExecutionCount,
        computeAverageMs:
          accumulator.gpuComputeSum / accumulator.gpuExecutionCount,
        grassComputeAverageMs,
        gapAverageMs: accumulator.gpuGapSum / accumulator.gpuExecutionCount,
        slowestPasses: this.buildSlowestPasses(accumulator),
      };
    }

    return {
      drawCallCount: accumulator.drawCallCount,
      renderPassCount: accumulator.renderPassCount,
      computePassCount: accumulator.computePassCount,
      liveBytes: resources.liveResourceAllocationSumInBytes,
      peakBytes: resources.liveResourceAllocationPeakInBytes,
      textureBytes: resources.liveTextureAllocationSumInBytes,
      bufferBytes: resources.liveBufferAllocationSumInBytes,
      largestResources: agrimensor.largestResources(LARGEST_RESOURCE_COUNT),
      gpu,
    };
  }

  private emitSnapshot() {
    const now = performance.now();
    const elapsedMs = now - this.lastSnapshotUpdate;
    if (this.frameCount === 0) {
      this.lastSnapshotUpdate = now;
      return;
    }

    const { canvas, renderer } = renderDevice;
    const shadowPages = this.shadowPages && { ...this.shadowPages };

    const snapshot: MonitoringSnapshot = {
      fps: {
        live: this.frameCount / (elapsedMs / 1000),
        target: frameCadence.effectiveFps,
        refreshHz: frameCadence.refreshRateInHz,
        missedFrames: this.missedFrames,
      },
      physics: {
        rate: this.physicsStepCount / (elapsedMs / 1_000),
        maxSteps: this.physicsMaxSteps,
        catchUpSteps: this.physicsCatchUpSteps,
      },
      output: {
        width: canvas.width,
        height: canvas.height,
        pixelRatio: renderer.getPixelRatio(),
      },
      frameBudgetMs: 1000 / frameCadence.effectiveFps,
      grass: this.grassStats,
      shadowPages,
      device: this.buildDeviceMetrics(),
    };

    eventBus.emit("engine-monitoring-update", snapshot);
    this.lastSnapshotUpdate = now;
    this.frameCount = 0;
    this.missedFrames = 0;
    this.physicsStepCount = 0;
    this.physicsMaxSteps = 0;
    this.physicsCatchUpSteps = 0;
    this.device = createAccumulator();
  }
}

export const performanceMonitor = new PerformanceMonitor();
