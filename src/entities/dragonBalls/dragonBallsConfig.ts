import { Color } from "three";
import { uniform } from "three/tsl";

export const config = {
  BALL_COUNT: 7,
  STAR_RING_RADIUS: 0.14,
};

export const uniforms = {
  uTint: uniform(new Color(0.7, 0.45, 0.06).convertSRGBToLinear()),
  uTintDiffuseScale: uniform(1.74),
  uBorderColor: uniform(new Color(1, 0.27, 0).convertSRGBToLinear()),
  uBorderDiffuseScale: uniform(10),
  uBorderSharpness: uniform(0.99),
  uStarColor: uniform(new Color(1, 0.16, 0).convertSRGBToLinear()),
  uStarDiffuseScale: uniform(10),
  uSpecular: uniform(10),
  uShininess: uniform(500),
  uOpacity: uniform(0.5),
  uShadowSoftness: uniform(1),
};
