import { Vector2 } from "three";
import { uniform } from "three/tsl";

export const MAX_CANOPY_SWAY = 0.8;

export const uniforms = {
  uCanopyDiffuseScale: uniform(0.6),
  uCanopySwaySpeed: uniform(1.35),
  uCanopyWind: uniform(new Vector2()),
  uBarkDiffuseScale: uniform(3.5),
  uBarkNormalScale: uniform(3),
  uBarkUvScale: uniform(3),
};
