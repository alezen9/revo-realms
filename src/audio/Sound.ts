import type { Collider } from "@dimforge/rapier3d";
import { RevoColliderType } from "../physics/colliderTypes";
import { MathUtils, Vector3 } from "three";
import {
  Audio,
  AudioListener,
  AudioLoader,
  LoadingManager,
  PositionalAudio,
} from "three";

import ambientUrl from "/audio/ambient/ambient.mp3?url";
import lakeUrl from "/audio/ambient/lake.mp3?url";
import hitWoodUrl from "/audio/collisions/hitWood.mp3?url";
import hitStoneUrl from "/audio/collisions/hitStone.mp3?url";
import { type Stage } from "../rendering/scene/Stage";
import type { EventBus } from "../app/EventBus";

const MIN_IMPACT_SPEED_SQUARED = 5;
const MAX_IMPACT_SPEED_SQUARED = 400;
const MIN_IMPACT_VOLUME = 0.01;
const MAX_IMPACT_VOLUME = 0.25;

export class Sound {
  private readonly impactVelocity = new Vector3();

  private playImpactSound(playerCollider: Collider, impactSound: Audio) {
    const body = playerCollider.parent();
    if (!body) return;
    body.linvel(this.impactVelocity);
    const impactSpeedSquared = this.impactVelocity.lengthSq();
    if (impactSpeedSquared < MIN_IMPACT_SPEED_SQUARED) return;
    const volume = MathUtils.clamp(
      MathUtils.mapLinear(
        impactSpeedSquared,
        MIN_IMPACT_SPEED_SQUARED,
        MAX_IMPACT_SPEED_SQUARED,
        MIN_IMPACT_VOLUME,
        MAX_IMPACT_VOLUME,
      ),
      MIN_IMPACT_VOLUME,
      MAX_IMPACT_VOLUME,
    );
    impactSound.setVolume(volume);
    impactSound.play();
  }

  onContact = (first: Collider, second: Collider, hasStarted: boolean) => {
    if (!hasStarted || !this.isReady || this.isMute) return;
    if (first.userData?.type !== RevoColliderType.Player)
      [first, second] = [second, first];
    if (first.userData?.type !== RevoColliderType.Player) return;
    const type = second.userData?.type;
    if (type === RevoColliderType.Wood)
      this.playImpactSound(first, this.hitWood);
    if (type === RevoColliderType.Stone)
      this.playImpactSound(first, this.hitStone);
  };

  private audioLoader: AudioLoader;
  private audioListener: AudioListener;
  private eventBus: EventBus;
  isReady = false;
  isMute = true;
  private isDisposed = false;
  private files: Array<Audio | PositionalAudio> = [];

  lake!: PositionalAudio;
  hitWood!: Audio;
  hitStone!: Audio;

  constructor(stage: Stage, eventBus: EventBus) {
    this.eventBus = eventBus;
    const manager = new LoadingManager();
    manager.onProgress = (_, itemsLoaded, itemsTotal) => {
      if (this.isDisposed) return;
      const percentage = Math.ceil((100 / itemsTotal) * itemsLoaded);
      this.eventBus.emit(
        "engine-loading-audio-progress",
        Math.min(percentage, 99),
      );
    };
    this.audioLoader = new AudioLoader(manager);
    this.audioListener = new AudioListener();
    stage.playerCamera.add(this.audioListener);
  }

  async toggleMute() {
    if (!this.isReady || this.isDisposed) return;
    const context = this.audioListener.context;
    if (context.state === "suspended") await context.resume();
    if (this.isDisposed) return;
    this.isMute = !this.isMute;
    for (const file of this.files) {
      let volume = file.userData.originalVolume;
      if (this.isMute) volume = 0;
      file.setVolume(volume);
      if (file.loop && !file.isPlaying) file.play();
    }
  }

  private newAudio(buffer: AudioBuffer, volume = 1, loop = false) {
    const audio = new Audio(this.audioListener);
    audio.setBuffer(buffer);
    audio.setVolume(0);
    audio.setLoop(loop);
    audio.userData.originalVolume = volume;
    this.files.push(audio);
    return audio;
  }

  private newPositionalAudio(
    buffer: AudioBuffer,
    volume = 1,
    loop = false,
    distance = 1,
  ) {
    const audio = new PositionalAudio(this.audioListener);
    audio.setBuffer(buffer);
    audio.setVolume(0);
    audio.setLoop(loop);
    audio.userData.originalVolume = volume;
    audio.setRefDistance(distance);
    this.files.push(audio);
    return audio;
  }

  async initAsync() {
    const [ambientBuffer, lakeBuffer, hitWoodBuffer, hitStoneBuffer] =
      await Promise.all([
        this.audioLoader.loadAsync(ambientUrl),
        this.audioLoader.loadAsync(lakeUrl),
        this.audioLoader.loadAsync(hitWoodUrl),
        this.audioLoader.loadAsync(hitStoneUrl),
      ]);
    if (this.isDisposed) return;

    this.newAudio(ambientBuffer, 0.05, true);
    this.lake = this.newPositionalAudio(lakeBuffer, 1, true, 50);
    this.hitWood = this.newAudio(hitWoodBuffer, 0, false);
    this.hitStone = this.newAudio(hitStoneBuffer, 0, false);

    this.isReady = true;
    this.eventBus.emit("engine-loading-audio-progress", 100);
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const file of this.files) {
      if (file.isPlaying) file.stop();
      file.gain.disconnect();
      file.removeFromParent();
    }
    this.files.length = 0;
    this.audioListener.gain.disconnect();
    this.audioListener.removeFromParent();
  }
}
