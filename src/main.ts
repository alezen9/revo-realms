import "./style.css";
import { mount } from "svelte";
import UiRoot from "./ui/index.svelte";
import { eventBus } from "./engine/events/EventBus";
import { performanceMonitor } from "./engine/debug/monitoring/PerformanceMonitor";
import { physics } from "./engine/physics/Physics";
import { renderDevice } from "./engine/render/RenderDevice";

const boot = async () => {
  mount(UiRoot, { target: document.body });

  try {
    eventBus.emit("engine-loading-core-progress", 0);
    if (!(await renderDevice.init())) return;
    if (!renderDevice.hasWebGpuBackend) {
      console.error("[main] Startup failed.", "WebGPU is required");
      eventBus.emit("engine-loading-failed", {
        headline: "WebGPU is required",
        hint: "This experience relies on WebGPU-specific rendering and simulation features. Please use a browser and device that support WebGPU.",
      });
      return;
    }
    if (!renderDevice.renderer.hasFeature("indirect-first-instance")) {
      console.error(
        "[main] Startup failed.",
        "WebGPU indirect-first-instance is required",
      );
      eventBus.emit("engine-loading-failed", {
        headline: "This device lacks a required WebGPU feature",
        hint: "Use a browser and device that support indirect-first-instance.",
      });
      return;
    }

    await performanceMonitor.initAsync();
    eventBus.emit("engine-loading-core-progress", 25);
    const [game] = await Promise.all([
      import("./game/startGame"),
      physics.initAsync(),
    ]);
    if (renderDevice.hasLostDevice) return;
    await game.startGame();
  } catch (error) {
    console.error("[main] Startup failed.", error);
    eventBus.emit("engine-loading-failed");
  }
};

boot();
