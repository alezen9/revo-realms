import { Vector2 } from "three";
import { uniform } from "three/tsl";

export const MAX_CANOPY_SWAY = 0.8;

export const spruceShadowConfig = { barkBiasMeters: 0, canopyBiasMeters: 0 };

export const canopySway = {
  speed: 1.35,
  windSpeedup: 1.5,
};

export const uniforms = {
  uCanopyDiffuseScale: uniform(0.6),
  uCanopySwayPhase: uniform(0),
  uCanopyAmbientAmount: uniform(0.1),
  uCanopyGustAmount: uniform(0.4),
  uCanopyWind: uniform(new Vector2()),
  uBarkDiffuseScale: uniform(3.5),
  uBarkNormalScale: uniform(3),
  uBarkUvScale: uniform(3),
};
