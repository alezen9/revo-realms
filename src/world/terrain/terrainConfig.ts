import { Color } from "three";
import { uniform } from "three/tsl";

export const config = {
  GRASS_GROUND_SOFTNESS: 0.25,
};

export const uniforms = {
  uGrassGroundColor: uniform(new Color(0.29, 0.31, 0.21).convertSRGBToLinear()),
  uDirtColor: uniform(new Color(0.89, 0.85, 0.75).convertSRGBToLinear()),
  uGravelColor: uniform(new Color(1, 1, 1).convertSRGBToLinear()),
  uSandColor: uniform(new Color(0.95, 0.87, 0.68).convertSRGBToLinear()),
  uMudColor: uniform(new Color(0.45, 0.38, 0.29).convertSRGBToLinear()),
  uDirtUvScale: uniform(42),
  uGravelUvScale: uniform(19),
  uSandUvScale: uniform(42),
  uMudUvScale: uniform(42),
  uGroundBlendSoftness: uniform(0.9),
  uGrassNormalScale: uniform(0.5),
  uBareNormalScale: uniform(1.5),
  uWaterNormalScale: uniform(0.35),
  uCausticsHighlightScale: uniform(0.4),
  uCausticsUv1Scale: uniform(31.53),
  uCausticsUv2Scale: uniform(58.71),
};
