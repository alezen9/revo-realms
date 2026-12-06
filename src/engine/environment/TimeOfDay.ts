import { MathUtils } from "three";

export const HOURS_PER_DAY = 24;
const SECONDS_PER_HOUR = 60;
const TWILIGHT_DEGREES = 8;
const TWILIGHT_FADE_DEGREES = 14;
const START_HOUR = 17 + 45 / 60;

export class TimeOfDay {
  isRunning = false;
  readonly speeds = { day: 1, twilight: 0.5, night: 4 };
  private currentHour = START_HOUR;
  private jumpCount = 0;

  get hour() {
    return this.currentHour;
  }

  get jumpRevision() {
    return this.jumpCount;
  }

  setHour(hour: number) {
    const wrappedHour = wrapHour(hour);
    if (wrappedHour === this.currentHour) return;
    this.currentHour = wrappedHour;
    this.jumpCount++;
  }

  advance(delta: number, sunHeight: number) {
    if (!this.isRunning || delta <= 0) return;
    const speed = getClockSpeed(this.speeds, sunHeight);
    const hours = (delta * speed) / SECONDS_PER_HOUR;
    this.currentHour = wrapHour(this.currentHour + hours);
  }
}

const wrapHour = (hour: number) =>
  ((hour % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;

export const timeOfDay = new TimeOfDay();

type ClockSpeeds = TimeOfDay["speeds"];

const getClockSpeed = (speeds: ClockSpeeds, sunHeight: number) => {
  const elevation = MathUtils.radToDeg(Math.asin(sunHeight));
  const twilight =
    1 -
    MathUtils.smoothstep(
      Math.abs(elevation),
      TWILIGHT_DEGREES,
      TWILIGHT_FADE_DEGREES,
    );
  const night =
    1 -
    MathUtils.smoothstep(elevation, -TWILIGHT_FADE_DEGREES, -TWILIGHT_DEGREES);
  const outsideTwilight = MathUtils.lerp(speeds.day, speeds.night, night);
  return MathUtils.lerp(outsideTwilight, speeds.twilight, twilight);
};
