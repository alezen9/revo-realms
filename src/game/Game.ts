import type { Player } from "../world/player/Player";
import type { Realm } from "../world/Realm";
import { playerConfig } from "../world/player/playerConfig";
import { updateEnvironmentWind } from "../world/environment/wind";
import { wind } from "../world/Wind";
import { eventBus } from "../engine/events/EventBus";
import { stage } from "../engine/render/Stage";
import { frameLoop } from "../engine/loop/FrameLoop";

export class Game {
  constructor(
    private readonly player: Player,
    private readonly realm: Realm,
  ) {}

  beforePhysics(fixedDelta: number) {
    const { player, realm } = this;
    player.beforePhysics(fixedDelta);
    realm.beforePhysics(
      fixedDelta,
      player.physicsPosition,
      player.physicsVelocity,
    );
  }

  afterPhysics(fixedDelta: number) {
    const { player, realm } = this;
    player.afterPhysics(fixedDelta);
    realm.afterPhysics();
    if (!player.needsRespawn) return;
    player.teleport(playerConfig.PLAYER_INITIAL_POSITION);
    frameLoop.skipRemainingSteps();
  }

  update(delta: number, alpha: number) {
    const { player, realm } = this;
    player.update(delta, alpha);
    stage.syncPlayerCameraUniforms();
    wind.update(delta, player.position);
    updateEnvironmentWind(delta, wind.uDirection.value);
    realm.update(delta, player, alpha);
    const { x, z } = player.position;
    eventBus.emit("game-player-pose", x, z, player.yaw);
  }
}
