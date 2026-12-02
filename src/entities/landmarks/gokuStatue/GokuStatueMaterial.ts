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
import { uniforms } from "./gokuStatueConfig";

const WET_DARKENING = 0.55;
const WET_ROUGHNESS = 0.35;
const SNOW_ROUGHNESS = 0.9;
const SNOW_SLOPE_START = 0.6;
const SNOW_SLOPE_FULL = 0.9;

export class GokuStatueMaterial extends VSMReceiverStandardMaterial {
  constructor() {
    super();

    const _uv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(assets.resources.concreteDiffuse, _uv);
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
    this.colorNode = mix(stoneColor, SNOW_ALBEDO, snow);
    const wetRoughness = mix(1, WET_ROUGHNESS, uWetness);
    this.roughnessNode = mix(wetRoughness, SNOW_ROUGHNESS, snow);

    const normal = texture(assets.resources.concreteNormal, _uv);
    this.normalNode = normalMap(normal.rgb, uniforms.uNormalScale);
  }
}
