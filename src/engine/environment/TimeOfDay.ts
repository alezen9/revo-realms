import { MathUtils } from "three";
import { uGameDeltaTimeInSeconds } from "../time/gameTime";
import { getSunHeight, HOURS_PER_DAY } from "./solarOrbit";

export const SECONDS_PER_HOUR = 60;
const TWILIGHT_SUN_HEIGHT = 0.14;
const DAY_SUN_HEIGHT = 0.24;
const START_HOUR = 6 + 20 / 60;

export class TimeOfDay {
  isRunning = false;
  readonly speeds = { day: 1, twilight: 0.5, night: 4 };
  hour = START_HOUR;
  jumpRevision = 0;

  get isNight() {
    return getSunHeight(this.hour) < 0;
  }

  setHour(hour: number) {
    this.hour = MathUtils.euclideanModulo(hour, HOURS_PER_DAY);
    this.jumpRevision++;
  }

  advance() {
    if (!this.isRunning) return;
    const { day, twilight, night } = this.speeds;
    const sunHeight = getSunHeight(this.hour);
    const dayShare = getDayShare(sunHeight);
    const nightShare = getDayShare(-sunHeight);
    const twilightShare = 1 - dayShare - nightShare;
    const speed =
      day * dayShare + twilight * twilightShare + night * nightShare;
    const delta = uGameDeltaTimeInSeconds.value;
    const hours = (delta * speed) / SECONDS_PER_HOUR;
    this.hour = (this.hour + hours) % HOURS_PER_DAY;
  }
}

export const timeOfDay = new TimeOfDay();

const getDayShare = (sunHeight: number) =>
  MathUtils.smoothstep(sunHeight, TWILIGHT_SUN_HEIGHT, DAY_SUN_HEIGHT);
