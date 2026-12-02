import {
  float,
  mix,
  normalWorld,
  smoothstep,
  texture,
  uv,
} from "three/tsl";
import { assets, environment, lighting } from "../../systems";
import { uniforms } from "./lakeRocksConfig";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { SNOW_ALBEDO } from "../weather/weatherConfig";

const WET_DARKENING = 0.6;
const SNOW_SLOPE_START = 0.6;
const SNOW_SLOPE_FULL = 0.9;

export class LakeRocksMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    const rockUv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(assets.resources.lakeRocksDiffuse, rockUv);
    const facingSun = normalWorld
      .dot(lighting.uDirectLightDirection.negate())
      .saturate();
    const directionalShade = mix(
      float(1).sub(uniforms.uShadeDepth),
      1,
      facingSun,
    );
    const shade = mix(1, directionalShade, lighting.uDirectLightShare);
    const { uWetness, uSnowCover } = environment;
    const wetDarkening = mix(1, WET_DARKENING, uWetness);
    const stoneColor = diffuse.rgb
      .mul(uniforms.uDiffuseScale)
      .mul(wetDarkening);
    const upFacing = smoothstep(
      SNOW_SLOPE_START,
      SNOW_SLOPE_FULL,
      normalWorld.y,
    );
    const snow = upFacing.mul(uSnowCover);
    const coveredColor = mix(stoneColor, SNOW_ALBEDO, snow);
    this.colorNode = coveredColor.mul(shade);
  }
}
