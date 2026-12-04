import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import {
  float,
  mix,
  normalMap,
  normalWorld,
  texture,
  uv,
  vec3,
} from "three/tsl";

import { RevoLambertMaterial } from "../../rendering/materials/RevoLambertMaterial";
import { playerConfig as config, playerUniforms } from "./playerConfig";

export class PlayerMaterial extends RevoLambertMaterial {
  constructor(
    private readonly assets: Assets,
    private readonly graphics: Graphics,
  ) {
    super(graphics.atmosphere);
    this.createMaterial();
  }

  private createMaterial() {
    const { SPIN_NORMAL_SCALE, SPIN_NORMAL_SCALE_MIN } = config;
    const { uDiffuseScale, uSpinFactor, uSpinBlurMax, uSunTintStrength } =
      playerUniforms;

    this.flatShading = false;

    const blurAmount = uSpinFactor.mul(uSpinBlurMax);

    const baseColor = texture(this.assets.resources.playerDiffuse, uv())
      .blur(blurAmount)
      .mul(uDiffuseScale);
    const { sunDirection, sunColor } = this.graphics.atmosphere;
    const sunFacing = normalWorld.dot(sunDirection).clamp();
    const sunTint = mix(vec3(1), sunColor, sunFacing.mul(uSunTintStrength));
    this.colorNode = baseColor.mul(sunTint);

    const normal = texture(this.assets.resources.playerNormal, uv()).blur(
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
