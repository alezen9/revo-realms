import { Vector2 } from "three";
import type { TpChangeEvent } from "tweakpane";
import type { DebugBinding, DebugPanel } from "../../tooling/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../tooling/debug/toolingFlags";
import { HOURS_PER_DAY, type TimeOfDay } from "../../app/TimeOfDay";

const HOURS_PER_RADIAN = HOURS_PER_DAY / (2 * Math.PI);
const MINUTES_PER_HOUR = 60;

const formatTime = (minute: number) => {
  const hourText = Math.floor(minute / MINUTES_PER_HOUR)
    .toString()
    .padStart(2, "0");
  const minuteText = (minute % MINUTES_PER_HOUR).toString().padStart(2, "0");
  return `${hourText}:${minuteText}`;
};

const ignoreRefresh = () => {};

class TimeDial {
  private readonly clock: TimeOfDay;
  private sync: VoidFunction;
  private readonly dial = { point: new Vector2() };
  private readonly binding: DebugBinding<Vector2>;
  private minute: number;
  private isRefreshing = false;
  private isScrubbing = false;

  constructor(debugPanel: DebugPanel, clock: TimeOfDay, sync: VoidFunction) {
    this.clock = clock;
    this.sync = sync;
    this.minute = Math.floor(clock.hour * MINUTES_PER_HOUR);
    this.setPoint();
    const folder = debugPanel.atmosphere.addFolder({
      title: "Time of day",
      expanded: false,
    });
    folder.addBinding(clock, "isRunning", { label: "Run cycle" });
    this.binding = folder.addBinding(this.dial, "point", {
      label: formatTime(this.minute),
      picker: "inline",
      expanded: true,
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
    });
    this.binding.on("change", this.onChange);
  }

  refresh = () => {
    const hasMinuteChanged = this.refreshLabel();
    if (hasMinuteChanged && !this.isScrubbing) this.refreshPoint();
  };

  private onChange = ({ value: { x, y }, last }: TpChangeEvent<Vector2>) => {
    if (this.isRefreshing) return;
    this.isScrubbing = !last;
    if (Math.hypot(x, y) >= 0.05) {
      this.clock.setHour(Math.atan2(x, -y) * HOURS_PER_RADIAN);
      this.refreshLabel();
      this.sync();
    }
    if (last) this.refreshPoint();
  };

  private refreshLabel() {
    const minute = Math.floor(this.clock.hour * MINUTES_PER_HOUR);
    if (this.minute === minute) return false;
    this.minute = minute;
    this.binding.label = formatTime(minute);
    return true;
  }

  private refreshPoint() {
    this.setPoint();
    this.isRefreshing = true;
    this.binding.refresh();
    this.isRefreshing = false;
  }

  private setPoint() {
    const angle = this.clock.hour / HOURS_PER_RADIAN;
    this.dial.point.set(Math.sin(angle), -Math.cos(angle));
  }
}

export const addAtmosphereTimeBindings = (
  debugPanel: DebugPanel,
  clock: TimeOfDay,
  sync: VoidFunction,
) =>
  TOOLING_FLAGS.debug
    ? new TimeDial(debugPanel, clock, sync).refresh
    : ignoreRefresh;

export const addAtmosphereExposureBindings = (
  debugPanel: DebugPanel,
  exposure: { compensation: number; current: number },
  onChange: VoidFunction,
) => {
  if (!TOOLING_FLAGS.debug) return;
  const folder = debugPanel.atmosphere.addFolder({
    title: "Exposure",
    expanded: false,
  });
  folder
    .addBinding(exposure, "compensation", {
      label: "Exposure compensation",
      min: -1,
      max: 1,
      step: 0.05,
    })
    .on("change", onChange);
  folder.addBinding(exposure, "current", {
    label: "Current exposure",
    readonly: true,
  });
};
