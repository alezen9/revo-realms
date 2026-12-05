import { Game } from "./Game";
import { Realm } from "../world/Realm";
import { Player } from "../world/player/Player";
import { Assets } from "../assets/Assets";
import { Atmosphere } from "../rendering/atmosphere/Atmosphere";
import { Sound } from "../audio/Sound";
import { PhysicsDebug } from "../tooling/debug/PhysicsDebug";
import { DebugPanel } from "../tooling/debug/DebugPanel";
import { TOOLING_FLAGS } from "../tooling/debug/toolingFlags";
import { EventBus } from "./EventBus";
import { Input } from "./Input";
import { PerformanceMonitor } from "../tooling/monitoring/PerformanceMonitor";
import { Physics } from "../physics/Physics";
import { Graphics } from "../rendering/Graphics";
import { PipelineWarmup } from "../rendering/PipelineWarmup";
import { DebugCameraControls } from "../tooling/debug/DebugCameraControls";
import { Stage } from "../rendering/scene/Stage";
import { FrameScheduler } from "./FrameScheduler";
import { GameClock } from "./GameClock";
import { PhysicsScheduler } from "../physics/PhysicsScheduler";
import { Landmarks } from "../world/Landmarks";
import { Wind } from "../world/Wind";
import { mountUi } from "../ui/mountUi";

export const startGame = async () => {
  const eventBus = new EventBus();
  const debugPanel = await DebugPanel.create();
  const stage = new Stage();
  const graphics = new Graphics(stage, debugPanel, eventBus);
  const pipelineWarmup = new PipelineWarmup(graphics, stage);
  const assets = new Assets(eventBus);
  const sound = new Sound(stage, eventBus);
  const input = new Input(eventBus);
  const physicsWorld = new Physics();
  physicsWorld.onContact = sound.onContact;
  const physicsDebug = TOOLING_FLAGS.debug
    ? new PhysicsDebug(physicsWorld, stage, debugPanel)
    : undefined;
  const physicsScheduler = new PhysicsScheduler();
  const gameClock = new GameClock(eventBus, input, debugPanel);
  const frameScheduler = new FrameScheduler();
  const performanceMonitor = new PerformanceMonitor(
    eventBus,
    graphics,
    frameScheduler,
    physicsScheduler,
    gameClock,
  );
  const landmarks = new Landmarks();
  const wind = new Wind(eventBus, landmarks);

  const unmountUi = mountUi({ eventBus, gameClock, landmarks, sound, wind });
  let game: Game | undefined;
  let realm: Realm | undefined;
  let debugCamera: DebugCameraControls | undefined;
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
    sound.dispose();
    graphics.dispose();
    assets.dispose();
    debugPanel.dispose();
    physicsWorld.dispose();
    unmountUi();
    eventBus.removeAllListeners();
  });

  try {
    eventBus.emit("engine-loading-core-progress", 0);
    await graphics.init();
    if (isDisposed) return;
    if (!graphics.hasWebGpuBackend) {
      console.error("[main] Startup failed.", "WebGPU is required");
      eventBus.emit("engine-loading-failed", {
        headline: "WebGPU is required",
        hint: "This experience relies on WebGPU-specific rendering and simulation features. Please use a browser and device that support WebGPU.",
      });
      return;
    }

    if (TOOLING_FLAGS.debug)
      debugCamera = new DebugCameraControls(
        stage,
        graphics.canvas,
        eventBus,
        debugPanel,
      );
    await performanceMonitor.initAsync();
    if (isDisposed) return;
    eventBus.emit("engine-loading-core-progress", 25);
    await Promise.all([physicsWorld.initAsync(), assets.initAsync(graphics)]);
    if (isDisposed) {
      physicsWorld.dispose();
      return;
    }

    const atmosphere = new Atmosphere(
      graphics.renderer,
      assets.resources.noiseAtlas,
      stage,
      debugPanel,
      eventBus,
    );
    graphics.initFramePipeline(
      assets.resources.heightfield.shadowBounds,
      atmosphere,
      assets.resources.noiseAtlas,
    );
    performanceMonitor.setShadowPageStats(graphics.vsmPass.stats);
    eventBus.emit("engine-loading-core-progress", 75);
    sound
      .initAsync()
      .catch((error) => console.error("[setup] Audio init failed.", error));

    const player = new Player({
      assets,
      stage,
      graphics,
      physicsWorld,
      input,
      debugPanel,
    });
    realm = new Realm(
      {
        assets,
        graphics,
        wind,
        stage,
        debugPanel,
        physicsWorld,
        eventBus,
        pipelineWarmup,
        landmarks,
        sound,
      },
      player.position,
    );
    performanceMonitor.setGrassProvider(realm.readGrassStats);
    game = new Game({
      debugPanel,
      performanceMonitor,
      physicsWorld,
      physicsScheduler,
      graphics,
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
