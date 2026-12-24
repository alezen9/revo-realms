import { uGameDeltaTimeInSeconds } from "./gameTime";

export const FIXED_DELTA_IN_SECONDS = 1 / 60;

export class FixedStep {
  private remainderInSeconds = 0;
  pendingSteps = 0;
  progressToNextStep = 0;

  update() {
    this.remainderInSeconds += uGameDeltaTimeInSeconds.value;
    this.pendingSteps = Math.floor(
      this.remainderInSeconds / FIXED_DELTA_IN_SECONDS,
    );
    this.remainderInSeconds -= this.pendingSteps * FIXED_DELTA_IN_SECONDS;
    this.progressToNextStep = this.remainderInSeconds / FIXED_DELTA_IN_SECONDS;
  }
}

export const fixedStep = new FixedStep();
