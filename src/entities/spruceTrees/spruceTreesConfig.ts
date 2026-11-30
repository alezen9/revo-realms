import { uniform } from "three/tsl";

export const MAX_CANOPY_SWAY = 0.8;

export const uniforms = {
  uCanopyDiffuseScale: uniform(0.6),
  uCanopyDrag: uniform(0.004),
  uCanopySwayAmount: uniform(0.015),
  uCanopySwaySpeed: uniform(2),
  uBarkDiffuseScale: uniform(3.5),
  uBarkNormalScale: uniform(3),
  uBarkUvScale: uniform(3),
};
