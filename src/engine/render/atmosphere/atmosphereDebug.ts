import { Vector2 } from "three";
import type { TpChangeEvent } from "tweakpane";
import { debugPanel, type DebugBinding } from "../../debug/DebugPanel";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { HOURS_PER_DAY, timeOfDay } from "../../environment/TimeOfDay";
import type { CloudLayer } from "./CloudLayer";
import { mediumSettings } from "./luts/atmosphereMedium";
import type { SkyLight } from "./SkyLight";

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
  private readonly dial = { point: new Vector2() };
  private readonly binding: DebugBinding<Vector2>;
  private minute: number;
  private isRefreshing = false;
  private isScrubbing = false;

  constructor() {
    this.minute = Math.floor(timeOfDay.hour * MINUTES_PER_HOUR);
    this.setPoint();
    const folder = debugPanel.atmosphere.addFolder({
      title: "Time of day",
      expanded: false,
    });
    folder.addBinding(timeOfDay, "isRunning", { label: "Run cycle" });
    const { speeds } = timeOfDay;
    folder.addBinding(speeds, "day", {
      label: "Day speed",
      min: 0.1,
      max: 10,
      step: 0.1,
    });
    folder.addBinding(speeds, "twilight", {
      label: "Sunrise and sunset speed",
      min: 0.1,
      max: 10,
      step: 0.1,
    });
    folder.addBinding(speeds, "night", {
      label: "Night speed",
      min: 0.1,
      max: 10,
      step: 0.1,
    });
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
      timeOfDay.setHour(Math.atan2(x, -y) * HOURS_PER_RADIAN);
      this.refreshLabel();
    }
    if (last) this.refreshPoint();
  };

  private refreshLabel() {
    const minute = Math.floor(timeOfDay.hour * MINUTES_PER_HOUR);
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
    const angle = timeOfDay.hour / HOURS_PER_RADIAN;
    this.dial.point.set(Math.sin(angle), -Math.cos(angle));
  }
}

export const addAtmosphereTimeBindings = () =>
  TOOLING_FLAGS.debug ? new TimeDial().refresh : ignoreRefresh;

export const addAtmosphereMediumBindings = (onChange: VoidFunction) => {
  if (!TOOLING_FLAGS.debug) return;
  const folder = debugPanel.atmosphere.addFolder({
    title: "Air",
    expanded: false,
  });
  const { ozone, mieScattering, mieAbsorption, mieAnisotropy } = mediumSettings;
  folder
    .addBinding(ozone, "value", {
      label: "Ozone (purple twilight)",
      min: 0,
      max: 5,
      step: 0.05,
    })
    .on("change", onChange);
  folder
    .addBinding(mieScattering, "value", {
      label: "Mie scattering (haze glow)",
      min: 0,
      max: 0.03,
      step: 0.0005,
    })
    .on("change", onChange);
  folder
    .addBinding(mieAbsorption, "value", {
      label: "Mie absorption (haze darkening)",
      min: 0,
      max: 0.02,
      step: 0.0005,
    })
    .on("change", onChange);
  folder
    .addBinding(mieAnisotropy, "value", {
      label: "Mie anisotropy (sun glow tightness)",
      min: 0,
      max: 0.95,
      step: 0.01,
    })
    .on("change", onChange);
};

export const addAtmosphereCloudBindings = ({ settings }: CloudLayer) => {
  if (!TOOLING_FLAGS.debug) return;
  const folder = debugPanel.atmosphere.addFolder({
    title: "Clouds",
    expanded: false,
  });
  folder.addBinding(settings, "driftSpeed", {
    label: "Drift speed",
    min: 0,
    max: 5,
    step: 0.1,
  });
  folder.addBinding(settings, "changeSpeed", {
    label: "Shape change speed",
    min: 0,
    max: 5,
    step: 0.1,
  });
};

export const addAtmosphereLightBindings = (skyLight: SkyLight) => {
  if (!TOOLING_FLAGS.debug) return;
  const folder = debugPanel.atmosphere.addFolder({
    title: "Light",
    expanded: false,
  });
  const { uSkyBrightness, uNightBrightness, uExposureCompensation } = skyLight;
  folder.addBinding(uExposureCompensation, "value", {
    label: "Exposure compensation",
    min: -2,
    max: 2,
    step: 0.05,
  });
  folder.addBinding(uNightBrightness, "value", {
    label: "Night brightness",
    min: 0,
    max: 1,
    step: 0.01,
  });
  folder.addBinding(uSkyBrightness, "value", {
    label: "Sky brightness",
    min: 0,
    max: 3,
    step: 0.05,
  });
};
