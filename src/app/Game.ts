import type { Player } from "../world/player/Player";
import { playerConfig } from "../world/player/playerConfig";
import type { Vector3 } from "three";
import type { Realm } from "../world/Realm";
import { updateEnvironmentWind } from "../world/environment/wind";
import { debounce } from "lodash-es";
import type { DebugPanel } from "../tooling/debug/DebugPanel";
import type { EventBus } from "./EventBus";
import type { PerformanceMonitor } from "../tooling/monitoring/PerformanceMonitor";
import type { Physics } from "../physics/Physics";
import { rendererConfig } from "../engine/render/RenderDevice";
import type { PhysicsDebug } from "../tooling/debug/PhysicsDebug";
import type { DebugCameraControls } from "../tooling/debug/DebugCameraControls";
import type { Stage } from "../engine/render/Stage";
import type { FrameScheduler } from "./FrameScheduler";
import type { GameClock } from "./GameClock";
import type { PhysicsScheduler } from "../physics/PhysicsScheduler";
import type { Wind } from "../world/Wind";
import { framePipeline } from "../engine/render/FramePipeline";
import { renderDevice } from "../engine/render/RenderDevice";

export type Sizes = {
  width: number;
  height: number;
  dpr: number;
  aspect: number;
};

type GameDependencies = {
  debugPanel: DebugPanel;
  performanceMonitor: PerformanceMonitor;
  physicsWorld: Physics;
  physicsScheduler: PhysicsScheduler;
  eventBus: EventBus;
  gameClock: GameClock;
  frameScheduler: FrameScheduler;
  stage: Stage;
  wind: Wind;
  player: Player;
  realm: Realm;
  debugCamera?: DebugCameraControls;
  physicsDebug?: PhysicsDebug;
};

export class Game {
  private resizeObserver?: ResizeObserver;
  private hasStopped = false;
  private hasRenderedFirstFrame = false;

  constructor(private dependencies: GameDependencies) {}

  prepare() {
    this.onResize();
  }

  teleport(position: Vector3) {
    if (!this.hasStopped) this.dependencies.player.teleport(position);
  }

  private debugGame() {
    const { debugPanel, frameScheduler } = this.dependencies;
    const folder = debugPanel.engine.addFolder({
      title: "Performance",
      expanded: false,
    });
    const config = {
      renderDivisor: frameScheduler.divisor,
    };

    const cadences = frameScheduler.getRenderCadences();
    const options: Record<string, number> = {};
    for (const cadence of cadences)
      options[cadence.fps.toFixed(2)] = cadence.divisor;

    folder
      .addBinding(config, "renderDivisor", {
        label: "Render FPS",
        options,
      })
      .on("change", ({ value }) => frameScheduler.setRenderDivisor(value));

    folder
      .addBinding(rendererConfig, "resolutionScale", {
        label: "Resolution scale",
        min: 0.4,
        max: 1,
        step: 0.05,
      })
      .on("change", () => renderDevice.applyResolution());
  }

  private getSizes(): Sizes {
    const width = window.innerWidth;
    const height = window.innerHeight;
    return {
      width,
      height,
      dpr: Math.min(window.devicePixelRatio, 1.5),
      aspect: width / height,
    };
  }

  private onResize = () => {
    const { stage, debugCamera, eventBus } = this.dependencies;
    const sizes = this.getSizes();
    stage.resizePlayerCamera(sizes.aspect);
    stage.syncPlayerCameraUniforms();
    debugCamera?.resize(sizes.aspect);
    eventBus.emit("engine-render-target-resize", sizes);
  };

  private onResizeDebounced = debounce(this.onResize, 300);

  private onAnimationFrame = (timestamp: DOMHighResTimeStamp) => {
    const {
      gameClock,
      physicsScheduler,
      physicsWorld,
      performanceMonitor,
      frameScheduler,
      eventBus,
      debugCamera,
      physicsDebug,
      stage,
      wind,
      realm,
      player,
    } = this.dependencies;
    gameClock.update(timestamp);
    if (gameClock.isPaused) return;

    physicsScheduler.update(gameClock.delta);

    const { fixedDelta } = physicsScheduler;
    for (let i = 0; i < physicsScheduler.pendingSteps; i++) {
      player.beforePhysics(fixedDelta);
      realm.beforePhysics(
        fixedDelta,
        player.physicsPosition,
        player.physicsVelocity,
      );
      physicsWorld.step();
      player.afterPhysics(fixedDelta);
      realm.afterPhysics();
      if (player.needsRespawn) {
        this.teleport(playerConfig.PLAYER_INITIAL_POSITION);
        break;
      }
    }
    performanceMonitor.samplePhysics();

    frameScheduler.update();
    if (!frameScheduler.shouldRender) return;

    const delta = gameClock.consumeRenderDelta();
    performanceMonitor.sampleRender(timestamp);
    debugCamera?.update();
    physicsDebug?.update();
    physicsWorld.applyPoses(physicsScheduler.alpha);
    player.update(delta, physicsScheduler.alpha);
    stage.syncPlayerCameraUniforms();
    wind.update(delta, player.position);
    updateEnvironmentWind(delta, wind.uDirection.value);
    realm.update(delta, player, physicsScheduler.alpha);
    this.publishPlayerPose();
    framePipeline.update(delta);
    framePipeline.render();

    if (!this.hasRenderedFirstFrame) {
      this.hasRenderedFirstFrame = true;
      eventBus.emit("engine-loading-core-progress", 100);
    }
  };

  private publishPlayerPose() {
    const { eventBus, player } = this.dependencies;
    const { x, z } = player.position;
    eventBus.emit("game-player-pose", x, z, player.yaw);
  }

  stop() {
    if (this.hasStopped) return;
    this.hasStopped = true;
    renderDevice.renderer.setAnimationLoop(null);
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.onResizeDebounced.cancel();
  }

  async startLoopAsync() {
    const { frameScheduler, gameClock } = this.dependencies;
    await frameScheduler.initAsync();
    if (this.hasStopped) return;
    this.debugGame();
    gameClock.reset();

    this.onResize();
    this.resizeObserver = new ResizeObserver(this.onResizeDebounced);
    this.resizeObserver.observe(document.body);

    renderDevice.renderer.setAnimationLoop(this.onAnimationFrame);
  }
}
