export const HOURS_PER_DAY = 24;
const SECONDS_PER_HOUR = 60;

export class TimeOfDay {
  private currentHour = 6 + 27 / 60;
  isRunning = false;

  get hour() {
    return this.currentHour;
  }

  setHour(hour: number) {
    this.currentHour = hour % HOURS_PER_DAY;
    if (this.currentHour < 0) this.currentHour += HOURS_PER_DAY;
  }

  advance(delta: number) {
    if (this.isRunning && delta > 0) {
      this.setHour(this.currentHour + delta / SECONDS_PER_HOUR);
    }
  }
}
