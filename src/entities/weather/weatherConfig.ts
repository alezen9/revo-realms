import { Vector2 } from "three";
import { uniform, vec3 } from "three/tsl";

export const SNOW_ALBEDO = vec3(0.8, 0.84, 0.88);

export const WEATHER_KIND = {
  wind: 0,
  rain: 1,
  snow: 2,
} as const;

export const uniforms = {
  uKind: uniform(0, "uint"),
  uBoxCenter: uniform(new Vector2()),
  uBoxTop: uniform(0),
  uBoxBottom: uniform(0),
  uPixelAngle: uniform(0.001),
  uRespawnSeed: uniform(0, "uint"),
};

export const config = {
  BOX_SIZE: 48,
  BOX_ABOVE: 22,
  BOX_BELOW: 18,
  FADE_SECONDS: 1,
  WORKGROUP_SIZE: 64,
};
