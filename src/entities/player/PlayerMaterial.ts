import {
  float,
  mix,
  normalMap,
  normalWorld,
  texture,
  uv,
  vec3,
} from "three/tsl";
import { assets, lighting } from "../../systems";
import { RevoLambertMaterial } from "../../systems/lighting/RevoLambertMaterial";
import { playerConfig as config, playerUniforms } from "./playerConfig";

export class PlayerMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    this.createMaterial();
  }

  private createMaterial() {
    const { SPIN_NORMAL_SCALE, SPIN_NORMAL_SCALE_MIN } = config;
    const { uDiffuseScale, uSpinFactor, uSpinBlurMax, uSunTintStrength } =
      playerUniforms;

    this.flatShading = false;

    const blurAmount = uSpinFactor.mul(uSpinBlurMax);

    const baseColor = texture(assets.resources.playerDiffuse, uv())
      .blur(blurAmount)
      .mul(uDiffuseScale);
    const sunFacing = normalWorld.dot(lighting.uSunDir.negate()).clamp();
    const sunTint = mix(
      vec3(1),
      lighting.uSunColor,
      sunFacing.mul(uSunTintStrength),
    );
    this.colorNode = baseColor.mul(sunTint);

    const normal = texture(assets.resources.playerNormal, uv()).blur(
      blurAmount,
    );
    const normalScale = mix(
      float(SPIN_NORMAL_SCALE),
      float(SPIN_NORMAL_SCALE_MIN),
      uSpinFactor,
    );
    this.normalNode = normalMap(normal, normalScale);
  }
}
