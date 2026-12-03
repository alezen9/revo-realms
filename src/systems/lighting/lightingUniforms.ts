import { Color, type Vector2, type Vector3 } from "three";
import { uniform } from "three/tsl";

export const createLightingUniforms = (
  sunDirection: Vector3,
  sunDirectionXZ: Vector2,
) => ({
  uSunDir: uniform(sunDirection),
  uSunDirXZ: uniform(sunDirectionXZ),
  uSunColor: uniform(new Color()),
  uSunIntensity: uniform(0),
  uSunRadiance: uniform(new Color()),
  uHemiSkyColor: uniform(new Color()),
  uHemiGroundColor: uniform(new Color()),
  uHemiIntensity: uniform(0),
});

export type LightingUniforms = ReturnType<typeof createLightingUniforms>;
