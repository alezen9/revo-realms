import { Color, MathUtils, Vector3 } from "three";
import { float, Fn, uniform } from "three/tsl";
import { getSunDirection } from "../../environment/solarOrbit";
import { timeOfDay } from "../../environment/TimeOfDay";
import { OBSERVER_ALTITUDE_IN_KILOMETERS } from "./luts/atmosphereMedium";
import { sampleTransmittance } from "./luts/TransmittanceLut";

export const SUN_ENERGY = 7.5;
const MOON_ENERGY = 0.065;
const SUN_TINT = new Color(1, 1, 1);
const MOON_TINT = new Color(0.88, 0.93, 1);

export const uSunDirection = uniform(new Vector3());
export const uMoonVisibility = uniform(0);

export const uLightDirection = uniform(new Vector3());
export const uLightTint = uniform(new Color());
export const uLightIntensity = uniform(0);

export const getLightColor = Fn(() => {
  const altitude = float(OBSERVER_ALTITUDE_IN_KILOMETERS);
  const throughAir = sampleTransmittance(altitude, uLightDirection.y);
  return throughAir.mul(uLightTint);
});

export const updateSunAndMoon = () => {
  const sun = getSunDirection(timeOfDay.hour, uSunDirection.value);
  const sunVisibility = MathUtils.smoothstep(sun.y, 0, 0.006);
  const moonVisibility = MathUtils.smoothstep(-sun.y, 0.035, 0.15);
  uMoonVisibility.value = moonVisibility;

  if (sun.y > 0) {
    uLightDirection.value.copy(sun);
    uLightTint.value.copy(SUN_TINT);
    uLightIntensity.value = SUN_ENERGY * sunVisibility;
    return;
  }

  uLightDirection.value.copy(sun).negate();
  uLightTint.value.copy(MOON_TINT);
  uLightIntensity.value = MOON_ENERGY * moonVisibility;
};
