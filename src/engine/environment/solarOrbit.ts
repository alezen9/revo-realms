import { MathUtils, Vector3 } from "three";

export const HOURS_PER_DAY = 24;
const LATITUDE = MathUtils.degToRad(41);
const ORIENTATION = MathUtils.degToRad(27);
const EAST = new Vector3(Math.cos(ORIENTATION), 0, Math.sin(ORIENTATION));
const EQUINOX_NOON = new Vector3(
  -Math.sin(LATITUDE) * Math.sin(ORIENTATION),
  Math.cos(LATITUDE),
  Math.sin(LATITUDE) * Math.cos(ORIENTATION),
);
export const CELESTIAL_POLE = new Vector3().crossVectors(EQUINOX_NOON, EAST);

export const getSunDirection = (hour: number, target: Vector3) => {
  const angleFromNoon = getAngleFromNoon(hour);
  return target
    .copy(EAST)
    .multiplyScalar(-Math.sin(angleFromNoon))
    .addScaledVector(EQUINOX_NOON, Math.cos(angleFromNoon));
};

export const getSunHeight = (hour: number) =>
  EQUINOX_NOON.y * Math.cos(getAngleFromNoon(hour));

const getAngleFromNoon = (hour: number) =>
  (hour / HOURS_PER_DAY - 0.5) * 2 * Math.PI;
