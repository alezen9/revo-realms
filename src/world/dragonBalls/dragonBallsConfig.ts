import { Color, Vector3 } from "three";
import { uniform } from "three/tsl";

export const config = {
  BALL_COUNT: 7,
  BALL_RADIUS: 0.35,
  ICOSPHERE_DETAIL: 1,
  STAR_RING_RADIUS: 0.14,
  LAKE_BALL_INDEX: 6,
  HEXAGON_SOCKET_COUNT: 6,
  CENTER_SOCKET_NAME: "dragon-ball-socket-7",
  SOCKET_NAME_PREFIX: "dragon-ball-socket-",
  SHARD_MAX_DELAY: 0.35,
  SHARD_SPREAD: 2,
  STAR_STAGGER: 0.05,
};

export const flight = {
  seconds: 1.6,
  arcMinHeight: 4,
  arcHeightPerMeter: 0.2,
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
  uFlightStart: uniform(new Vector3()),
  uFlightEnd: uniform(new Vector3()),
  uFlightHeight: uniform(0),
  uFlightProgress: uniform(0),
  uFlightGlow: uniform(12),
};
