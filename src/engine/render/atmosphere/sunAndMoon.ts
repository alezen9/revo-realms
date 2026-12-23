import { Color, MathUtils, Vector3 } from "three";
import { float, Fn, uniform } from "three/tsl";
import { computeSolarDirections } from "../../environment/solarOrbit";
import { timeOfDay } from "../../environment/TimeOfDay";
import { OBSERVER_ALTITUDE } from "./luts/atmosphereMedium";
import { sampleTransmittance } from "./luts/TransmittanceLut";

export const SUN_ENERGY = 7.5;
const MOON_ENERGY = 0.065;
const SUN_TINT = new Color(1, 1, 1);
const MOON_TINT = new Color(0.88, 0.93, 1);

export const uSunDirection = uniform(new Vector3());
export const uMoonDirection = uniform(new Vector3());
export const uMoonVisibility = uniform(0);

// the sun by day, the moon by night
export const uLightDirection = uniform(new Vector3());
export const uLightTint = uniform(new Color());
export const uLightIntensity = uniform(0);

export const getLightColor = Fn(() => {
  const altitude = float(OBSERVER_ALTITUDE);
  const throughAir = sampleTransmittance(altitude, uLightDirection.y);
  return throughAir.mul(uLightTint);
});

export const updateSunAndMoon = () => {
  const sun = uSunDirection.value;
  const moon = uMoonDirection.value;
  computeSolarDirections(timeOfDay.hour, sun, moon);

  const sunVisibility = MathUtils.smoothstep(sun.y, 0, 0.006);
  const moonVisibility = MathUtils.smoothstep(moon.y, 0.035, 0.15);
  uMoonVisibility.value = moonVisibility;

  const isNight = sun.y < 0;
  uLightDirection.value.copy(isNight ? moon : sun);
  uLightTint.value.copy(isNight ? MOON_TINT : SUN_TINT);
  uLightIntensity.value = isNight
    ? MOON_ENERGY * moonVisibility
    : SUN_ENERGY * sunVisibility;
};
