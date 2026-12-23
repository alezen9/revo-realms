import { MathUtils, Vector3 } from "three";
import { HOURS_PER_DAY } from "./TimeOfDay";

const LATITUDE = MathUtils.degToRad(41);
const ORIENTATION = MathUtils.degToRad(27);
const EAST = new Vector3(Math.cos(ORIENTATION), 0, Math.sin(ORIENTATION));
const EQUINOX_NOON = new Vector3(
  -Math.sin(LATITUDE) * Math.sin(ORIENTATION),
  Math.cos(LATITUDE),
  Math.sin(LATITUDE) * Math.cos(ORIENTATION),
);
export const CELESTIAL_POLE = new Vector3().crossVectors(EQUINOX_NOON, EAST);

export const computeSolarDirections = (
  hour: number,
  sun: Vector3,
  moon: Vector3,
) => {
  const hourAngle = (hour / HOURS_PER_DAY - 0.5) * 2 * Math.PI;
  sun
    .copy(EAST)
    .multiplyScalar(-Math.sin(hourAngle))
    .addScaledVector(EQUINOX_NOON, Math.cos(hourAngle));
  moon.copy(sun).negate();
};

export const getSunHeight = (hour: number) => {
  const hourAngle = (hour / HOURS_PER_DAY - 0.5) * 2 * Math.PI;
  return EQUINOX_NOON.y * Math.cos(hourAngle);
};
