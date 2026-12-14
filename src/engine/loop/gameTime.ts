import { uniform } from "three/tsl";

export const uGameTimeInSeconds = uniform(0);
export const uGameDeltaTimeInSeconds = uniform(0);

export const GameTime = {
  timeSeconds: 0,
  deltaSeconds: 0,
  reset() {
    this.timeSeconds = 0;
    this.deltaSeconds = 0;
    uGameTimeInSeconds.value = 0;
    uGameDeltaTimeInSeconds.value = 0;
  },
  update(deltaSeconds: number) {
    this.deltaSeconds = deltaSeconds;
    this.timeSeconds += deltaSeconds;
    uGameTimeInSeconds.value = this.timeSeconds;
  },
};
