import { debugCamera } from "../engine/debug/DebugCameraControls";
import { performanceMonitor } from "../engine/debug/monitoring/PerformanceMonitor";
import { physicsDebug } from "../engine/debug/PhysicsDebug";
import { timeOfDay } from "../engine/environment/TimeOfDay";
import { eventBus } from "../engine/events/EventBus";
import { fixedStep } from "../engine/time/FixedStep";
import { frameCadence } from "../engine/time/FrameCadence";
import { gameClock } from "../engine/time/GameClock";
import { physics } from "../engine/physics/Physics";
import { framePipeline } from "../engine/render/FramePipeline";
import { renderDevice } from "../engine/render/RenderDevice";
import { stage } from "../engine/render/Stage";
import { guidingWind } from "../world/guidingWind/GuidingWind";
import { submergedDepth } from "../world/lake/SubmergedDepth";
import { player } from "../world/player/Player";
import { Realm } from "../world/Realm";
import { weatherSystem } from "../world/weather/WeatherSystem";

export class Game {
  private readonly realm = new Realm();

  async start() {
    this.update();
    submergedDepth.render();
    await framePipeline.compileShaders();
    await frameCadence.measureRefreshRate();
    performanceMonitor.setGrassProvider(this.realm.readGrassStats);
    renderDevice.renderer.setAnimationLoop(this.runFrame);
    eventBus.emit("engine-loading-core-progress", 100);
  }

  private runFrame = (timestamp: DOMHighResTimeStamp) => {
    frameCadence.update();
    if (!frameCadence.shouldRender) return;

    gameClock.update(timestamp);
    if (gameClock.isPaused) return;

    fixedStep.update();
    performanceMonitor.samplePhysics();
    performanceMonitor.sampleRender(timestamp, framePipeline.shadowPass.stats);

    for (let step = 0; step < fixedStep.pendingSteps; step++)
      this.stepPhysics();
    this.update();
    framePipeline.render();
  };

  private stepPhysics() {
    player.beforePhysics();
    this.realm.beforePhysics();
    physics.step();
    player.afterPhysics();
    this.realm.afterPhysics();
  }

  private update() {
    physics.applyPoses();
    timeOfDay.advance();
    player.update();
    debugCamera?.update();
    physicsDebug?.update();
    stage.syncCameraUniforms();
    guidingWind.update();
    weatherSystem.update();
    this.realm.update();
  }
}
