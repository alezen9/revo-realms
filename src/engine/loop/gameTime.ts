import { uniform } from "three/tsl";

export const uGameTime = uniform(0);
export const uGameDeltaTime = uniform(0);

export const GameTime = {
  timeSeconds: 0,
  deltaSeconds: 0,
  reset() {
    this.timeSeconds = 0;
    this.deltaSeconds = 0;
    uGameTime.value = 0;
    uGameDeltaTime.value = 0;
  },
  update(deltaSeconds: number) {
    this.deltaSeconds = deltaSeconds;
    this.timeSeconds += deltaSeconds;
    uGameTime.value = this.timeSeconds;
  },
};
