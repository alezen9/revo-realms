import { uniform } from "three/tsl";

export const config = {
  SHADOW_DEPTH_BIAS_METERS: 0,
  BLADE: { width: 0.9, thickness: 0.4, height: 7.5 },
  GUARD: { width: 4.02, thickness: 0.2, height: 0.52, base: 5.27 },
};

export const uniforms = {
  uDiffuseScale: uniform(3.4),
  uNormalScale: uniform(2.3),
  uAoScale: uniform(1),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1.35),
};
