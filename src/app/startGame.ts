import { Game } from "./Game";
import { Realm } from "../world/Realm";
import { Player } from "../world/player/Player";
import { assets } from "../assets/Assets";
import { atmosphere } from "../engine/render/atmosphere/Atmosphere";
import { physicsDebug } from "../tooling/debug/PhysicsDebug";
import { debugPanel } from "../tooling/debug/DebugPanel";
import { eventBus } from "./EventBus";
import { input } from "./Input";
import { performanceMonitor } from "../tooling/monitoring/PerformanceMonitor";
import { physics } from "../physics/Physics";
import { pipelineWarmup } from "../engine/render/PipelineWarmup";
import { debugCamera } from "../tooling/debug/DebugCameraControls";
import { stage } from "../engine/render/Stage";
import { frameScheduler } from "./FrameScheduler";
import { gameClock } from "./GameClock";
import { physicsScheduler } from "../physics/PhysicsScheduler";
import { landmarks } from "../world/Landmarks";
import { wind } from "../world/Wind";
import { mountUi } from "../ui/mountUi";
import { framePipeline } from "../engine/render/FramePipeline";
import { renderDevice } from "../engine/render/RenderDevice";

export const startGame = async () => {
  const unmountUi = mountUi({ eventBus, gameClock, landmarks, wind });
  let game: Game | undefined;
  let realm: Realm | undefined;
  let isDisposed = false;
  eventBus.on("engine-device-lost", () => game?.stop());
  import.meta.hot?.dispose(() => {
    if (isDisposed) return;
    isDisposed = true;
    game?.stop();
    performanceMonitor.dispose();
    realm?.dispose();
    debugCamera?.dispose();
    physicsDebug?.dispose();
    gameClock.dispose();
    wind.dispose();
    input.dispose();
    framePipeline.dispose();
    renderDevice.dispose();
    assets.dispose();
    debugPanel.dispose();
    physics.dispose();
    unmountUi();
    eventBus.removeAllListeners();
  });

  try {
    eventBus.emit("engine-loading-core-progress", 0);
    await renderDevice.init();
    if (isDisposed) return;
    if (!renderDevice.hasWebGpuBackend) {
      console.error("[main] Startup failed.", "WebGPU is required");
      eventBus.emit("engine-loading-failed", {
        headline: "WebGPU is required",
        hint: "This experience relies on WebGPU-specific rendering and simulation features. Please use a browser and device that support WebGPU.",
      });
      return;
    }

    await performanceMonitor.initAsync();
    if (isDisposed) return;
    eventBus.emit("engine-loading-core-progress", 25);
    await Promise.all([physics.initAsync(), assets.initAsync()]);
    if (isDisposed) {
      physics.dispose();
      return;
    }

    atmosphere.init();
    framePipeline.init();
    eventBus.emit("engine-loading-core-progress", 75);

    const player = new Player({
      assets,
      stage,
      physicsWorld: physics,
      input,
      debugPanel,
    });
    realm = new Realm(
      {
        assets,
        wind,
        stage,
        debugPanel,
        physicsWorld: physics,
        eventBus,
        pipelineWarmup,
        landmarks,
      },
      player.position,
    );
    performanceMonitor.setGrassProvider(realm.readGrassStats);
    game = new Game({
      debugPanel,
      performanceMonitor,
      physicsWorld: physics,
      physicsScheduler,
      eventBus,
      gameClock,
      frameScheduler,
      stage,
      wind,
      player,
      realm,
      debugCamera,
      physicsDebug,
    });
    game.prepare();
    eventBus.emit("engine-loading-core-progress", 90);

    const { completed, error } = await pipelineWarmup.runStartupPrewarmAsync();
    if (isDisposed) return;
    if (completed && import.meta.env.DEV)
      console.info("[main] Prewarm completed.");
    if (error)
      console.error("[main] Prewarm failed. Continuing startup.", error);
    await game.startLoopAsync();
  } catch (error) {
    if (isDisposed) return;
    console.error("[main] Startup failed.", error);
    eventBus.emit("engine-loading-failed");
  }
};
