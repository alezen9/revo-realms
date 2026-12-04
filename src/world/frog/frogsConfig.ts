import { Color } from "three";
import { uniform } from "three/tsl";

export const config = {
  BIG_FROG: { size: 1.65, maxLeap: 2.5 },
  SMALL_FROG: { size: 1.25, maxLeap: 1.9 },
  JUMP_CLIP: { takeoff: 0.2, landing: 20 / 30, end: 0.8 },
  ALERT_RADIUS: 4,
  ARC_HEIGHT_PER_METER: 0.25,
  DIVE_DEPTH: 0.3,
  GROUND_RAY_HEIGHT: 20,
  KICK_SPEED: 0.08,
  KICK_RAY_REACH: 0.5,
  COLLIDER_RADIUS: 0.15,
  COLLIDER_HEIGHT: 0.1,
};

export const motion = {
  jumpSpeed: 2,
};

export const uniforms = {
  uTint: uniform(new Color(0.51, 0.75, 0.45)),
  uDiffuseScale: uniform(0.8),
  uNormalScale: uniform(1),
};
