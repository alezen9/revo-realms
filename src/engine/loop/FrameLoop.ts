import { eventBus } from "../events/EventBus";
import { physics } from "../physics/Physics";
import { debugCamera } from "../debug/DebugCameraControls";
import { physicsDebug } from "../debug/PhysicsDebug";
import { performanceMonitor } from "../debug/monitoring/PerformanceMonitor";
import { framePipeline } from "../render/FramePipeline";
import { renderDevice } from "../render/RenderDevice";
import { fixedStep } from "./FixedStep";
import { frameCadence } from "./FrameCadence";
import { debugFrameLoop } from "./frameLoopDebug";
import { gameClock } from "./GameClock";
import { timeOfDay } from "../environment/TimeOfDay";
import { getSunHeight } from "../environment/solarOrbit";

export type FrameBody = {
  beforePhysics: (fixedDelta: number) => void;
  afterPhysics: (fixedDelta: number) => void;
  update: (delta: number, alpha: number) => void;
};

export class FrameLoop {
  private body?: FrameBody;
  private shouldSkipSteps = false;
  private hasRenderedFirstFrame = false;

  async start(body: FrameBody) {
    this.body = body;
    await frameCadence.initAsync();
    if (this.body !== body) return;
    debugFrameLoop();
    gameClock.reset();
    renderDevice.renderer.setAnimationLoop(this.onAnimationFrame);
  }

  stop() {
    this.body = undefined;
    renderDevice.renderer.setAnimationLoop(null);
  }

  skipRemainingSteps() {
    this.shouldSkipSteps = true;
  }

  private onAnimationFrame = (timestamp: DOMHighResTimeStamp) => {
    const { body } = this;
    if (!body) return;
    gameClock.update(timestamp);
    if (gameClock.isPaused) return;

    fixedStep.update(gameClock.delta);
    const { fixedDelta } = fixedStep;
    for (let step = 0; step < fixedStep.pendingSteps; step++) {
      body.beforePhysics(fixedDelta);
      physics.step();
      body.afterPhysics(fixedDelta);
      if (this.shouldSkipSteps) break;
    }
    this.shouldSkipSteps = false;
    performanceMonitor.samplePhysics();

    frameCadence.update();
    if (!frameCadence.shouldRender) return;

    const delta = gameClock.consumeRenderDelta();
    performanceMonitor.sampleRender(timestamp, framePipeline.shadowPass.stats);
    debugCamera?.update();
    physicsDebug?.update();
    physics.applyPoses(fixedStep.alpha);
    body.update(delta, fixedStep.alpha);
    const sunHeight = getSunHeight(timeOfDay.hour);
    timeOfDay.advance(delta, sunHeight);
    framePipeline.update(delta);
    framePipeline.render();

    if (this.hasRenderedFirstFrame) return;
    this.hasRenderedFirstFrame = true;
    eventBus.emit("engine-loading-core-progress", 100);
  };
}

export const frameLoop = new FrameLoop();
