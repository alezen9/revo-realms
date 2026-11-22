import { Color, Vector3 } from "three";
import { uniform } from "three/tsl";

export const config = {
  PADS_PER_SIDE: 2,
  PAD_SEED: 101,
  FROG_SPOT_Z: -0.22,
  COLLIDER_RADIUS: 0.36,
  COLLIDER_HALF_THICKNESS: 0.02,
  COLLIDER_FRICTION: 0.3,
  SWELL_FREQUENCY: 0.9,
  SWELL_SPEED: 0.5,
  DIP_RADIUS: 1.6,
  ON_WATER_RATE: 4,
  MAX_ON_WATER_HEIGHT: 1.2,
  PUSH_RADIUS: 2.4,
  MIN_DRIFT_SPEED: 0.001,
  MIN_SPIN_SPEED: 0.001,
};

export const motion = {
  pushStrength: 1.5,
  wakeDrag: 0.25,
  drag: 0.2,
  spinDrag: 0.5,
};

export const uniforms = {
  uTint: uniform(new Color(0.51, 0.64, 0.55)),
  uDiffuseScale: uniform(6.4),
  uRoughnessScale: uniform(1),
  uNormalScale: uniform(0.8),
  uStemColor: uniform(new Color(0.12, 0.2, 0.08)),
  uSwell: uniform(0.02),
  uRippleLift: uniform(0.8),
  uDipDepth: uniform(0.3),
  uPlayerPosition: uniform(new Vector3()),
  uPlayerOnWater: uniform(0),
};
