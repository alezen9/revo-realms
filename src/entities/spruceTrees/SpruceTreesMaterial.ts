import {
  float,
  mix,
  normalMap,
  normalWorld,
  smoothstep,
  texture,
  uv,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets, environment } from "../../systems";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { SNOW_ALBEDO } from "../weather/weatherConfig";
import { uniforms } from "./spruceTreesConfig";

const WET_BARK_DARKENING = 0.5;
const CANOPY_SNOW_SLOPE_START = 0.2;
const CANOPY_SNOW_SLOPE_FULL = 0.8;
const CANOPY_SNOW_SHARE = 0.7;

export class SpruceTreesCanopyMaterial extends VSMReceiverLambertMaterial {
  constructor(position: Node<"vec3">) {
    super();
    this.forceSinglePass = true;

    const diffuse = texture(assets.resources.spruceCanopyDiffuse, uv());
    const needleColor = diffuse.rgb.mul(uniforms.uCanopyDiffuseScale);
    const upFacing = smoothstep(
      CANOPY_SNOW_SLOPE_START,
      CANOPY_SNOW_SLOPE_FULL,
      normalWorld.y,
    );
    const snow = upFacing.mul(environment.uSnowCover).mul(CANOPY_SNOW_SHARE);
    this.colorNode = mix(needleColor, SNOW_ALBEDO, snow);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;
    this.softShadowNode = float(1);

    this.positionNode = position;
  }
}

export class SpruceTreesBarkMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;
    const barkUv = uv().mul(uniforms.uBarkUvScale);
    const diffuse = texture(assets.resources.spruceBarkDiffuse, barkUv);
    const wetDarkening = mix(1, WET_BARK_DARKENING, environment.uWetness);
    this.colorNode = diffuse.rgb
      .mul(uniforms.uBarkDiffuseScale)
      .mul(wetDarkening);

    const normal = texture(assets.resources.spruceBarkNormal, barkUv);
    this.normalNode = normalMap(normal, uniforms.uBarkNormalScale);
  }
}
