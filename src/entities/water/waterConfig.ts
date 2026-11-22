import { Color, Vector2, Vector3 } from "three";
import { uniform } from "three/tsl";
import { lighting } from "../../systems";

export const rippleConfig = {
  strength: 0.12,
  speed: 1.8,
  lifetime: 3,
  splashStrength: 0.08,
};

export const uniforms = {
  uRippleShading: uniform(0.2),
  uRippleRefraction: uniform(0.16),
  uPlayerRippleRefraction: uniform(0.03),
  uPlayerRefractionReach: uniform(1.5),
  uPlayerPosition: uniform(new Vector3()),
  uPlayerRadius: uniform(0),
  uUvScale: uniform(7),
  uNormalScale: uniform(0.05),
  uRefractionStrength: uniform(0.1),
  uFresnelScale: uniform(1.5),
  uSpeed: uniform(0.03),
  uNoiseScrollDir: uniform(new Vector2(0.1, 0)),
  uShininess: uniform(500),
  uMinDist: uniform(0),
  uMaxDist: uniform(0),
  uSunDir: uniform(lighting.sunDirection),
  uSunColor: uniform(lighting.sunColor.clone()),
  uTworld: uniform(new Vector3()),
  uBworld: uniform(new Vector3()),
  uNworld: uniform(new Vector3()),
  uHighlightsGlow: uniform(4),
  uHighlightFresnelInfluence: uniform(0.35),
  uDepthDistance: uniform(20),
  uAbsorptionRGB: uniform(new Vector3(0.35, 0.1, 0.08)),
  uInscatterTint: uniform(new Color(0.0, 0.09, 0.09)),
  uInscatterStrength: uniform(0.85),
  uAbsorptionScale: uniform(15),
  uMinOpacity: uniform(0.5),
  uHighlightsSpread: uniform(0.35),
  uDepthOpacityScale: uniform(0.1),
  uHighlightsDepthOpacityScale: uniform(0.05),
};
