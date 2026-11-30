import { DoubleSide } from "three";
import {
  faceDirection,
  float,
  step,
  texture,
  transformNormalToView,
  uv,
  varying,
  vec2,
  vertexIndex,
} from "three/tsl";
import { VSMReceiverLambertMaterial } from "../../../../systems/vsm/VSMReceiverMaterials";
import { assets } from "../../../../systems";
import { uniforms } from "./expedition33FlagConfig";
import { type Expedition33FlagCompute } from "./Expedition33FlagCompute";
import { getParticleNormal } from "./data";

export class Expedition33FlagMaterial extends VSMReceiverLambertMaterial {
  constructor(compute: Expedition33FlagCompute) {
    super();
    this.side = DoubleSide;

    this.positionNode = compute.positions.element(vertexIndex).xyz;

    const normal = getParticleNormal(compute.positions, vertexIndex);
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
    this.colorNode = design.mul(uniforms.uDiffuseScale);
    this.emissiveNode = design.mul(isGold.mul(uniforms.uEmissive));
  }
}
