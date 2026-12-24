import { debugPanel } from "../debug/DebugPanel";

const REFRESHES_TO_MEASURE = 60;
const REFRESH_RATE_TOLERANCE = 0.1;

export class FrameCadence {
  targetFps = 120;
  refreshRateInHz = 60;
  shouldRender = false;
  private refreshCount = 0;

  constructor() {
    this.debug();
  }

  get refreshesPerFrame() {
    return Math.ceil(
      this.refreshRateInHz / this.targetFps - REFRESH_RATE_TOLERANCE,
    );
  }

  get effectiveFps() {
    return this.refreshRateInHz / this.refreshesPerFrame;
  }

  async measureRefreshRate() {
    const refreshIntervalsInMs: number[] = [];
    let previousTimestamp = await waitForNextRefresh();
    while (refreshIntervalsInMs.length < REFRESHES_TO_MEASURE) {
      const timestamp = await waitForNextRefresh();
      refreshIntervalsInMs.push(timestamp - previousTimestamp);
      previousTimestamp = timestamp;
    }
    refreshIntervalsInMs.sort((a, b) => a - b);
    const medianIntervalInMs = refreshIntervalsInMs[REFRESHES_TO_MEASURE / 2];
    this.refreshRateInHz = Math.round(1000 / medianIntervalInMs);
  }

  update() {
    this.refreshCount++;
    this.shouldRender = this.refreshCount % this.refreshesPerFrame === 0;
  }

  private debug() {
    debugPanel.engine.addBinding(this, "targetFps", {
      label: "Render FPS",
      options: { 120: 120, 60: 60, 40: 40, 30: 30 },
    });
  }
}

const waitForNextRefresh = () =>
  new Promise<DOMHighResTimeStamp>((resolve) => requestAnimationFrame(resolve));

export const frameCadence = new FrameCadence();
