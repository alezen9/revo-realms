export const HOURS_PER_DAY = 24;
const SECONDS_PER_HOUR = 60;
const START_HOUR = 6 + 10 / 60;

export class TimeOfDay {
  isRunning = false;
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

  advance(delta: number) {
    if (!this.isRunning || delta <= 0) return;
    this.currentHour = wrapHour(this.currentHour + delta / SECONDS_PER_HOUR);
  }
}

const wrapHour = (hour: number) =>
  ((hour % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;

export const timeOfDay = new TimeOfDay();
