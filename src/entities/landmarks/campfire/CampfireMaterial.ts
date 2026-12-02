import {
  mix,
  normalMap,
  normalWorld,
  smoothstep,
  texture,
  uv,
} from "three/tsl";
import { assets, environment } from "../../../systems";
import { VSMReceiverStandardMaterial } from "../../../systems/vsm/VSMReceiverMaterials";
import { SNOW_ALBEDO } from "../../weather/weatherConfig";

const WET_DARKENING = 0.6;
const WET_ROUGHNESS = 0.3;
const SNOW_ROUGHNESS = 0.9;
const SNOW_SLOPE_START = 0.6;
const SNOW_SLOPE_FULL = 0.9;

export class CampfireMaterial extends VSMReceiverStandardMaterial {
  constructor() {
    super();
    const diffuse = texture(assets.resources.campfireDiffuse, uv());
    const { uWetness, uSnowCover } = environment;
    const wetDarkening = mix(1, WET_DARKENING, uWetness);
    const campfireColor = diffuse.rgb.mul(2).mul(wetDarkening);
    const upFacing = smoothstep(
      SNOW_SLOPE_START,
      SNOW_SLOPE_FULL,
      normalWorld.y,
    );
    const snow = upFacing.mul(uSnowCover);
    this.colorNode = mix(campfireColor, SNOW_ALBEDO, snow);
    const normalRoughness = texture(
      assets.resources.campfireNormalRoughness,
      uv(),
    );
    this.normalNode = normalMap(normalRoughness.rgb);
    const wetRoughness = mix(normalRoughness.a, WET_ROUGHNESS, uWetness);
    this.roughnessNode = mix(wetRoughness, SNOW_ROUGHNESS, snow);
  }
}
