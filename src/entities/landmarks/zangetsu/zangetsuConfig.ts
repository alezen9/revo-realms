import { uniform } from "three/tsl";

export const config = {
  SHADOW_DEPTH_BIAS_METERS: 0,
  BLADE: { width: 1.4, thickness: 0.4, height: 6.5 },
};

export const uniforms = {
  uDiffuseScale: uniform(3),
  uNormalScale: uniform(2),
  uAoScale: uniform(1),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1),
};
