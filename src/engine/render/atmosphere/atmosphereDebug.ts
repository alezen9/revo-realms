import { Vector2 } from "three";
import type { TpChangeEvent } from "tweakpane";
import {
  debugPanel,
  type DebugBinding,
  type DebugFolder,
} from "../../debug/DebugPanel";
import { HOURS_PER_DAY } from "../../environment/solarOrbit";
import { timeOfDay } from "../../environment/TimeOfDay";
import { cloudLayer } from "./CloudLayer";
import {
  uMieAbsorption,
  uMieAnisotropy,
  uMieScattering,
  uOzone,
} from "./luts/atmosphereMedium";
import { uStarBrightness } from "./Sky";
import { skyLight } from "./SkyLight";

const HOURS_PER_RADIAN = HOURS_PER_DAY / (2 * Math.PI);
const DIAL_REFRESH_MILLISECONDS = 100;
const CLOCK_SPEED_RANGE = { min: 0.1, max: 10, step: 0.1 };
const CLOUD_SPEED_RANGE = { min: 0, max: 5, step: 0.1 };

export const addAtmosphereBindings = (onAirChange: VoidFunction) => {
  const { atmosphere } = debugPanel;

  const time = atmosphere.addFolder({ title: "Time of day", expanded: false });
  time.addBinding(timeOfDay, "isRunning", { label: "Run cycle" });
  time.addBinding(timeOfDay.speeds, "day", {
    ...CLOCK_SPEED_RANGE,
    label: "Day speed",
  });
  time.addBinding(timeOfDay.speeds, "twilight", {
    ...CLOCK_SPEED_RANGE,
    label: "Sunrise and sunset speed",
  });
  time.addBinding(timeOfDay.speeds, "night", {
    ...CLOCK_SPEED_RANGE,
    label: "Night speed",
  });
  new TimeDial(time);

  const light = atmosphere.addFolder({ title: "Light", expanded: false });
  light.addBinding(skyLight.uExposureCompensation, "value", {
    label: "Exposure compensation",
    min: -2,
    max: 2,
    step: 0.05,
  });
  light.addBinding(skyLight.uNightBrightness, "value", {
    label: "Night brightness",
    min: 0,
    max: 1,
    step: 0.01,
  });
  light.addBinding(skyLight.uSkyBrightness, "value", {
    label: "Sky brightness",
    min: 0,
    max: 3,
    step: 0.05,
  });
  light.addBinding(uStarBrightness, "value", {
    label: "Star brightness",
    min: 0,
    max: 5,
    step: 0.05,
  });

  const clouds = atmosphere.addFolder({ title: "Clouds", expanded: false });
  clouds.addBinding(cloudLayer.settings, "driftSpeed", {
    ...CLOUD_SPEED_RANGE,
    label: "Drift speed",
  });
  clouds.addBinding(cloudLayer.settings, "changeSpeed", {
    ...CLOUD_SPEED_RANGE,
    label: "Shape change speed",
  });

  const air = atmosphere.addFolder({ title: "Air", expanded: false });
  const ozone = air.addBinding(uOzone, "value", {
    label: "Ozone (purple twilight)",
    min: 0,
    max: 5,
    step: 0.05,
  });
  const hazeGlow = air.addBinding(uMieScattering, "value", {
    label: "Mie scattering (haze glow)",
    min: 0,
    max: 0.03,
    step: 0.0005,
  });
  const hazeDarkening = air.addBinding(uMieAbsorption, "value", {
    label: "Mie absorption (haze darkening)",
    min: 0,
    max: 0.02,
    step: 0.0005,
  });
  air.addBinding(uMieAnisotropy, "value", {
    label: "Mie anisotropy (sun glow tightness)",
    min: 0,
    max: 0.95,
    step: 0.01,
  });
  ozone.on("change", onAirChange);
  hazeGlow.on("change", onAirChange);
  hazeDarkening.on("change", onAirChange);
};

class TimeDial {
  private readonly dial = { point: new Vector2() };
  private readonly binding: DebugBinding<Vector2>;
  private isRefreshing = false;

  constructor(folder: DebugFolder) {
    this.binding = folder.addBinding(this.dial, "point", {
      label: "",
      picker: "inline",
      expanded: true,
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
    });
    this.binding.on("change", this.onChange);
    window.setInterval(this.refresh, DIAL_REFRESH_MILLISECONDS);
  }

  // refreshing the panel also calls onChange
  private refresh = () => {
    const { hour } = timeOfDay;
    const angle = hour / HOURS_PER_RADIAN;
    this.dial.point.set(Math.sin(angle), -Math.cos(angle));
    this.binding.label = formatTime(hour);
    this.isRefreshing = true;
    this.binding.refresh();
    this.isRefreshing = false;
  };

  private onChange = ({ value }: TpChangeEvent<Vector2>) => {
    if (this.isRefreshing) return;
    timeOfDay.setHour(Math.atan2(value.x, -value.y) * HOURS_PER_RADIAN);
  };
}

const formatTime = (hour: number) => {
  const wholeHour = Math.floor(hour);
  const minute = Math.floor((hour - wholeHour) * 60);
  const hourText = wholeHour.toString().padStart(2, "0");
  const minuteText = minute.toString().padStart(2, "0");
  return `${hourText}:${minuteText}`;
};
