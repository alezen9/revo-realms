import { MathUtils } from "three";

const FLASH_DECAY_PER_SECOND = 22;
const RESTRIKE_DELAY_IN_SECONDS = 0.11;
const RESTRIKE_SHARE = 0.65;

export class Lightning {
  flash = 0;
  private ageInSeconds = Infinity;
  private brightness = 0;

  update = (delta: number, strikesPerMinute: number) => {
    const strikeChance = (strikesPerMinute / 60) * delta;
    if (Math.random() < strikeChance) {
      this.ageInSeconds = 0;
      this.brightness = MathUtils.randFloat(0.35, 1);
    }
    this.ageInSeconds += delta;
    const strike = Math.exp(-this.ageInSeconds * FLASH_DECAY_PER_SECOND);
    const restrikeAge = Math.max(
      this.ageInSeconds - RESTRIKE_DELAY_IN_SECONDS,
      0,
    );
    const hasRestruck = this.ageInSeconds >= RESTRIKE_DELAY_IN_SECONDS;
    const restrike = hasRestruck
      ? Math.exp(-restrikeAge * FLASH_DECAY_PER_SECOND) * RESTRIKE_SHARE
      : 0;
    this.flash = this.brightness * (strike + restrike);
  };
}
