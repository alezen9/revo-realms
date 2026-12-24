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
  private currentHour = START_HOUR;
  private jumpCount = 0;

  get hour() {
    return this.currentHour;
  }

  get isNight() {
    return getSunHeight(this.currentHour) < 0;
  }

  get jumpRevision() {
    return this.jumpCount;
  }

  setHour(hour: number) {
    this.currentHour = MathUtils.euclideanModulo(hour, HOURS_PER_DAY);
    this.jumpCount++;
  }

  advance() {
    if (!this.isRunning) return;
    const { day, twilight, night } = this.speeds;
    const sunHeight = getSunHeight(this.currentHour);
    const dayShare = getDayShare(sunHeight);
    const nightShare = getDayShare(-sunHeight);
    const twilightShare = 1 - dayShare - nightShare;
    const speed =
      day * dayShare + twilight * twilightShare + night * nightShare;
    const delta = uGameDeltaTimeInSeconds.value;
    const hours = (delta * speed) / SECONDS_PER_HOUR;
    this.currentHour = (this.currentHour + hours) % HOURS_PER_DAY;
  }
}

export const timeOfDay = new TimeOfDay();

const getDayShare = (sunHeight: number) =>
  MathUtils.smoothstep(sunHeight, TWILIGHT_SUN_HEIGHT, DAY_SUN_HEIGHT);
