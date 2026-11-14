import { uniform } from "three/tsl";

export const config = {
  BLADE: { width: 0.9, thickness: 0.4, height: 7.5 },
};

export const uniforms = {
  uDiffuseScale: uniform(3.4),
  uNormalScale: uniform(2.3),
  uAoScale: uniform(1),
  uMetalnessScale: uniform(1),
  uRoughnessScale: uniform(1.35),
};
