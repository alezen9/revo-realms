import { EventEmitter } from "tseep/lib/ee-safe";
import type { MonitoringSnapshot } from "../tooling/monitoring/monitoringTypes";
import type { Sizes } from "./Game";

type ResizeEvent = (sizes: Sizes) => void;

export type LoadingFailure = {
  headline: string;
  hint: string;
};

type EngineEvents = {
  "engine-camera-change": VoidFunction;
  "engine-render-target-resize": ResizeEvent;
  "engine-device-lost": VoidFunction;
  "engine-loading-resources-progress": (percentage: number) => void;
  "engine-loading-audio-progress": (percentage: number) => void;
  "engine-loading-core-progress": (percentage: number) => void;
  "engine-loading-failed": (failure?: LoadingFailure) => void;
  "engine-monitoring-update": (snapshot: MonitoringSnapshot) => void;
  "engine-slowmo-change": (enabled: boolean) => void;
};

type InputEvents = {
  "swipe-up": VoidFunction;
};

type GameEvents = {
  "game-player-pose": (x: number, z: number, yaw: number) => void;
  "game-wind-start": VoidFunction;
  "game-wind-end": VoidFunction;
  "wind-target-change": (targetId: string | null) => void;
};

type Events = EngineEvents & InputEvents & GameEvents;

export class EventBus {
  private emitter = new EventEmitter<Events>();
  private dispatchDepth = 0;
  private pendingMutations: VoidFunction[] = [];

  on<K extends keyof Events>(event: K, listener: Events[K]): () => void {
    if (this.dispatchDepth === 0) this.emitter.on(event, listener);
    else this.pendingMutations.push(() => this.emitter.on(event, listener));
    return () => {
      if (this.dispatchDepth === 0) this.emitter.off(event, listener);
      else this.pendingMutations.push(() => this.emitter.off(event, listener));
    };
  }

  emit<K extends keyof Events>(
    event: K,
    ...args: Parameters<Events[K]>
  ): boolean {
    this.dispatchDepth++;
    try {
      return this.emitter.emit(event, ...args);
    } finally {
      this.dispatchDepth--;
      if (this.dispatchDepth === 0 && this.pendingMutations.length) {
        // tseep traverses its live listener array during emit.
        for (const apply of this.pendingMutations) apply();
        this.pendingMutations.length = 0;
      }
    }
  }

  removeAllListeners<K extends keyof Events>(event?: K) {
    if (this.dispatchDepth === 0) this.emitter.removeAllListeners(event);
    else
      this.pendingMutations.push(() => this.emitter.removeAllListeners(event));
  }
}

export const eventBus = new EventBus();
