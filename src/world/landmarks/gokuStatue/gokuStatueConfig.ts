import { uniform } from "three/tsl";

export const uniforms = {
  uDiffuseScale: uniform(1.15),
  uNormalScale: uniform(1.5),
  uUvScale: uniform(4.75),
};

export const config = { SHADOW_DEPTH_BIAS_METERS: 0.275 };
