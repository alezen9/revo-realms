import { player } from "../world/player/Player";
import type { Realm } from "../world/Realm";
import { playerConfig } from "../world/player/playerConfig";
import { guidingWind } from "../world/guidingWind/GuidingWind";
import { weatherSystem } from "../world/weather/WeatherSystem";
import { eventBus } from "../engine/events/EventBus";
import { stage } from "../engine/render/Stage";
import { frameLoop } from "../engine/loop/FrameLoop";

export class Game {
  constructor(private readonly realm: Realm) {}

  beforePhysics(fixedDelta: number) {
    player.beforePhysics(fixedDelta);
    this.realm.beforePhysics(fixedDelta);
  }

  afterPhysics(fixedDelta: number) {
    player.afterPhysics(fixedDelta);
    this.realm.afterPhysics();
    if (!player.needsRespawn) return;
    player.teleport(playerConfig.PLAYER_INITIAL_POSITION);
    frameLoop.skipRemainingSteps();
  }

  update(alpha: number) {
    player.update(alpha);
    stage.syncCameraUniforms();
    guidingWind.update();
    weatherSystem.update();
    this.realm.update(alpha);
    const { x, z } = player.position;
    eventBus.emit("game-player-pose", x, z, player.yaw);
  }
}
