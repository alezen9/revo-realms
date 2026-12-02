import { DoubleSide } from "three";
import {
  faceDirection,
  float,
  mix,
  step,
  texture,
  transformNormalToView,
  uv,
  varying,
  vec2,
  vertexIndex,
} from "three/tsl";
import { VSMReceiverLambertMaterial } from "../../../../systems/vsm/VSMReceiverMaterials";
import { assets, environment } from "../../../../systems";
import { uniforms } from "./expedition33FlagConfig";
import { type Expedition33FlagCompute } from "./Expedition33FlagCompute";
import { getParticleNormal } from "./data";

const WET_CLOTH_DARKENING = 0.6;

export class Expedition33FlagMaterial extends VSMReceiverLambertMaterial {
  constructor(compute: Expedition33FlagCompute) {
    super();
    this.side = DoubleSide;

    this.positionNode = compute.data1.element(vertexIndex).xyz;

    const normal = getParticleNormal(compute.data1, vertexIndex);
    const normalView = varying(transformNormalToView(normal));
    this.normalNode = normalView.normalize().mul(faceDirection);

    const flagUv = uv();
    const flippedV = float(1).sub(flagUv.y);
    const designUv = vec2(flagUv.x, flippedV);
    const design = texture(
      assets.resources.expedition33FlagDiffuse,
      designUv,
    ).rgb;
    const isGold = step(0.25, design.r.max(design.g).max(design.b));
    const wetDarkening = mix(1, WET_CLOTH_DARKENING, environment.uWetness);
    this.colorNode = design.mul(uniforms.uDiffuseScale).mul(wetDarkening);

    this.emissiveNode = design.mul(isGold.mul(uniforms.uEmissiveScale));
  }
}
