import type { ResourceEntry } from "agrimensor";

export type { ResourceEntry };

export type DeviceGpuMetrics = {
  averageMs: number;
  renderAverageMs: number;
  computeAverageMs: number;
  grassComputeAverageMs: number | null;
  gapAverageMs: number;
  slowestPasses: DeviceGpuPassMetrics[];
};

export type DeviceGpuPassMetrics = {
  kind: "render" | "compute";
  label: string;
  averageMs: number;
};

export type DeviceMetrics = {
  drawCallCount: number;
  renderPassCount: number;
  computePassCount: number;
  liveBytes: number;
  peakBytes: number;
  textureBytes: number;
  bufferBytes: number;
  largestResources: readonly ResourceEntry[];
  gpu: DeviceGpuMetrics | null;
};

export type MonitoringSnapshot = {
  fps: {
    live: number;
    target: number;
    refreshHz: number;
    missedFrames: number;
  };
  physics: {
    rate: number;
    maxSteps: number;
    catchUpSteps: number;
  };
  output: {
    width: number;
    height: number;
    pixelRatio: number;
  };
  frameBudgetMs: number;
  grass: GrassMonitoringStats | null;
  shadowPages: ShadowPageStats | null;
  device: DeviceMetrics | null;
};

export type ShadowPageStats = {
  needed: number;
  capacity: number;
  drawn: number;
};

export type GrassMonitoringStats = {
  rendered: number;
  renderedPerLod: number[];
  total: number;
};
