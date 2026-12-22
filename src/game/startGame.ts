import { Game } from "./Game";
import { Realm } from "../world/Realm";
import { initPlayer, player } from "../world/player/Player";
import { atmosphere } from "../engine/render/atmosphere/Atmosphere";
import { eventBus } from "../engine/events/EventBus";
import { performanceMonitor } from "../engine/debug/monitoring/PerformanceMonitor";
import { pipelineWarmup } from "../engine/render/PipelineWarmup";
import { framePipeline } from "../engine/render/FramePipeline";
import { stage } from "../engine/render/Stage";
import { frameLoop } from "../engine/loop/FrameLoop";
import { renderDevice } from "../engine/render/RenderDevice";
import { addLakeRockCollider } from "../world/lake/LakeRocks";
import { weatherSystem } from "../world/weather/WeatherSystem";

export const startGame = async () => {
  eventBus.on("engine-device-lost", () => frameLoop.stop());
  stage.syncCameraUniforms();

  atmosphere.init();
  framePipeline.init();
  eventBus.emit("engine-loading-core-progress", 75);

  await addLakeRockCollider();
  initPlayer();
  weatherSystem.init();
  const realm = new Realm(player.position);
  const game = new Game(player, realm);
  eventBus.emit("engine-loading-core-progress", 90);

  const { completed, error } = await pipelineWarmup.runStartupPrewarmAsync();
  if (renderDevice.hasLostDevice) return;
  performanceMonitor.setGrassProvider(realm.readGrassStats);
  if (completed && import.meta.env.DEV)
    console.info("[main] Prewarm completed.");
  if (error) console.error("[main] Prewarm failed. Continuing startup.", error);
  await frameLoop.start(game);
};
