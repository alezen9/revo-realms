import type { Vector3 } from "three";
import type { MonitoringSnapshot } from "../debug/monitoring/monitoringTypes";
import type { Sizes } from "../render/RenderDevice";

export type LoadingFailure = {
  headline: string;
  hint: string;
};

type Events = {
  "engine-render-target-resize": [sizes: Sizes];
  "engine-loading-resources-progress": [percentage: number];
  "engine-loading-core-progress": [percentage: number];
  "engine-loading-failed": [failure?: LoadingFailure];
  "engine-monitoring-update": [snapshot: MonitoringSnapshot];
  "engine-pause-change": [isPaused: boolean];
  "swipe-up": [];
  "landmark-select": [landmarkId: string];
  "game-player-pose": [x: number, z: number, yaw: number];
  "game-wind-start": [];
  "game-wind-end": [];
  "wind-target-change": [targetId: string | null];
  "landmark-reach": [position: Vector3];
  "football-goal": [];
};

type Listener<Name extends keyof Events> = (...details: Events[Name]) => void;
type Listeners = { [Name in keyof Events]: Set<Listener<Name>> };

export class EventBus {
  private readonly listeners: Listeners = {
    "engine-render-target-resize": new Set(),
    "engine-loading-resources-progress": new Set(),
    "engine-loading-core-progress": new Set(),
    "engine-loading-failed": new Set(),
    "engine-monitoring-update": new Set(),
    "engine-pause-change": new Set(),
    "swipe-up": new Set(),
    "landmark-select": new Set(),
    "game-player-pose": new Set(),
    "game-wind-start": new Set(),
    "game-wind-end": new Set(),
    "wind-target-change": new Set(),
    "landmark-reach": new Set(),
    "football-goal": new Set(),
  };

  on<Name extends keyof Events>(name: Name, listener: Listener<Name>) {
    const listeners = this.listeners[name];
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  emit<Name extends keyof Events>(name: Name, ...details: Events[Name]) {
    for (const listener of this.listeners[name]) listener(...details);
  }
}

export const eventBus = new EventBus();
