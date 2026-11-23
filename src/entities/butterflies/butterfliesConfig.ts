import { Vector3 } from "three";
import { uniform } from "three/tsl";

export const config = {
  COUNT: 160,
  SPAWN: { attempts: 64, bloom: 0.5 },
  ATLAS_COLUMNS: 2,
  ATLAS_CELLS: 4,
  SIZE_VARIATION: { min: 0.85, max: 1.15 },
  SPEED_VARIATION: { min: 0.75, max: 1.25 },
  HUE_VARIATION: 0.3,
  BRIGHTNESS_VARIATION: { min: 0.85, max: 1.15 },
  CRUISE_HEIGHT: { min: 3, max: 6 },
  HEIGHT_DRIFT: { amount: 0.6, speed: 0.4 },
  FLAPS_PER_SECOND: { min: 1.6, max: 2.4 },
  FLAPS_PER_BURST: 3,
  FLAPS_PER_CYCLE: 5,
  SURGE: { slowest: 0.75, fastest: 1.25 },
  GLIDE_BLEND_IN_FLAPS: 0.5,
  STROKE_BOB: 0.12,
  WING_ANGLE: { down: -0.4, up: 1.1, glide: 0.25 },
  WANDER_TURN_RATE: 4.5,
  WANDER_NOISE_SPEED: 0.03,
  ROAM: { margin: 20, homeTurnRate: 1.5 },
  BANK: { perTurnRate: 0.4, max: 0.5 },
  FLEE: {
    radius: 5,
    fadeRadii: 2,
    speed: 4,
    rise: 1.5,
    turnRate: 3,
    wanderWeight: 0.3,
    alarmRate: 5,
    calmRate: 0.6,
  },
};

export const uniforms = {
  uPlayerPosition: uniform(new Vector3()),
  uDiffuseScale: uniform(3),
  uSize: uniform(0.33),
  uSpeed: uniform(3.13),
};
