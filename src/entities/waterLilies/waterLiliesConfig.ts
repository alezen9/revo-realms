import { Color, Vector3 } from "three";
import { uniform } from "three/tsl";

export const config = {
  PADS_PER_SIDE: 2,
  PAD_SEED: 101,
  PERCH_Z: -0.22,
  PERCH_CLEAR_RADIUS: 0.228,
  CONTACT_RADIUS: 0.36,
  PERCH_KICK_SPEED: 0.08,
  BOB_SPEED: 1.3,
  SWELL_FREQUENCY: 0.9,
  SWELL_SPEED: 0.5,
  DIP_RADIUS: 1.6,
  PRESS_RATE: 4,
  MAX_PRESS_HEIGHT: 1.2,
  PUSH_RADIUS: 2.4,
  MIN_DRIFT_SPEED: 0.001,
};

export const uniforms = {
  uTint: uniform(new Color(0.51, 0.64, 0.55)),
  uDiffuseScale: uniform(6.4),
  uRoughnessScale: uniform(1),
  uNormalScale: uniform(0.8),
  uStemColor: uniform(new Color(0.12, 0.2, 0.08)),
  uBob: uniform(0.012),
  uSwell: uniform(0.02),
  uRippleLift: uniform(1),
  uDipDepth: uniform(0.3),
  uPushStrength: uniform(1.5),
  uAnchorStiffness: uniform(0.04),
  uDrag: uniform(0.2),
  uPlayerPosition: uniform(new Vector3()),
  uPlayerPress: uniform(0),
};
