import { Vector2 } from "three";
import type { TpChangeEvent } from "tweakpane";
import {
  debugPanel,
  type DebugBinding,
  type DebugFolder,
} from "../../debug/DebugPanel";
import { HOURS_PER_DAY, timeOfDay } from "../../environment/TimeOfDay";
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

export const addAtmosphereBindings = (onAirChange: VoidFunction) => {
  addTimeBindings();
  addLightBindings();
  addCloudBindings();
  addAirBindings(onAirChange);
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

const addTimeBindings = () => {
  const folder = debugPanel.atmosphere.addFolder({
    title: "Time of day",
    expanded: false,
  });
  const { speeds } = timeOfDay;
  folder.addBinding(timeOfDay, "isRunning", { label: "Run cycle" });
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
  new TimeDial(folder);
};

const addLightBindings = () => {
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
  folder.addBinding(uStarBrightness, "value", {
    label: "Star brightness",
    min: 0,
    max: 5,
    step: 0.05,
  });
};

const addCloudBindings = () => {
  const folder = debugPanel.atmosphere.addFolder({
    title: "Clouds",
    expanded: false,
  });
  const { settings } = cloudLayer;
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

const addAirBindings = (onChange: VoidFunction) => {
  const folder = debugPanel.atmosphere.addFolder({
    title: "Air",
    expanded: false,
  });
  folder
    .addBinding(uOzone, "value", {
      label: "Ozone (purple twilight)",
      min: 0,
      max: 5,
      step: 0.05,
    })
    .on("change", onChange);
  folder
    .addBinding(uMieScattering, "value", {
      label: "Mie scattering (haze glow)",
      min: 0,
      max: 0.03,
      step: 0.0005,
    })
    .on("change", onChange);
  folder
    .addBinding(uMieAbsorption, "value", {
      label: "Mie absorption (haze darkening)",
      min: 0,
      max: 0.02,
      step: 0.0005,
    })
    .on("change", onChange);
  folder.addBinding(uMieAnisotropy, "value", {
    label: "Mie anisotropy (sun glow tightness)",
    min: 0,
    max: 0.95,
    step: 0.01,
  });
};
