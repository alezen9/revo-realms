import type { Atmosphere } from "../../../../engine/render/atmosphere/Atmosphere";
import { DoubleSide, type Texture } from "three";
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
import { RevoLambertMaterial } from "../../../../engine/render/materials/RevoLambertMaterial";
import { uniforms } from "./expedition33FlagConfig";
import { type Expedition33FlagCompute } from "./Expedition33FlagCompute";
import { getParticleNormal } from "./data";

export class Expedition33FlagMaterial extends RevoLambertMaterial {
  constructor(
    atmosphere: Atmosphere,
    particlePositions: Expedition33FlagCompute["data1"],
    diffuse: Texture,
  ) {
    super(atmosphere);
    this.side = DoubleSide;

    this.positionNode = particlePositions.element(vertexIndex).xyz;

    const normal = getParticleNormal(particlePositions, vertexIndex);
    const normalView = varying(transformNormalToView(normal));
    this.normalNode = normalView.normalize().mul(faceDirection);

    const flagUv = uv();
    const flippedV = float(1).sub(flagUv.y);
    const designUv = vec2(flagUv.x, flippedV);
    const design = texture(diffuse, designUv).rgb;
    const isGold = step(0.25, design.r.max(design.g).max(design.b));
    this.colorNode = design.mul(uniforms.uDiffuseScale);

    this.emissiveNode = design.mul(isGold.mul(uniforms.uEmissive));
  }
}
