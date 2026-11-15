import { cameraPosition, mix, normalWorld, positionWorld } from "three/tsl";
import { lighting } from "../../systems";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { uniforms } from "./dragonBallsConfig";

export class DragonBallsMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    const outward = normalWorld;
    const viewRay = positionWorld.sub(cameraPosition).normalize();
    const facing = outward.dot(viewRay).abs();
    const border = facing.oneMinus().pow(uniforms.uBorderSharpness);
    const tint = uniforms.uTint.mul(uniforms.uTintDiffuseScale);
    const borderColor = uniforms.uBorderColor.mul(uniforms.uBorderDiffuseScale);
    this.colorNode = mix(tint, borderColor, border);

    const toSun = lighting.uSunDir.negate();
    const halfway = toSun.sub(viewRay).normalize();
    const highlight = outward
      .dot(halfway)
      .saturate()
      .pow(uniforms.uShininess)
      .mul(uniforms.uSpecular);
    const sunHighlight = lighting.uSunRadiance.mul(highlight);
    this.emissiveNode = sunHighlight;
    this.extraDirectSun = sunHighlight;

    this.softShadowNode = uniforms.uShadowSoftness;

    this.transparent = true;
    this.opacityNode = uniforms.uOpacity;
  }
}

export class DragonBallStarsMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.colorNode = uniforms.uStarColor.mul(uniforms.uStarDiffuseScale);
  }
}
