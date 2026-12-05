import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { DoubleSide, type Texture } from "three";
import {
  float,
  Fn,
  hash,
  instanceIndex,
  normalMap,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { gameTime } from "../../engine/loop/gameTime";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { config, uniforms } from "./waterLiliesConfig";

const { PADS_PER_SIDE, PAD_SEED, SWELL_FREQUENCY, SWELL_SPEED, DIP_RADIUS } =
  config;

export class WaterLilyPadsMaterial extends RevoStandardMaterial {
  readonly shadowOpacity;

  constructor(
    atmosphere: Atmosphere,
    waterLilyDiffuse: Texture,
    waterLilyNormal: Texture,
    lilyPosition: Node<"vec3">,
  ) {
    super(atmosphere);
    this.side = DoubleSide;
    this.metalness = 0;

    const padUv = getPadUv();
    const diffuse = texture(waterLilyDiffuse, padUv);
    this.colorNode = diffuse.rgb
      .mul(uniforms.uTint)
      .mul(uniforms.uDiffuseScale);
    this.shadowOpacity = diffuse.a;
    this.opacityNode = this.shadowOpacity;
    this.alphaTest = 0.5;

    const normalSpecular = texture(waterLilyNormal, padUv);
    this.normalNode = normalMap(normalSpecular, uniforms.uNormalScale);
    const specular = normalSpecular.a;
    const roughness = float(1).sub(specular);
    this.roughnessNode = roughness.mul(uniforms.uRoughnessScale);

    this.positionNode = lilyPosition;
  }
}

export const getPadUv = Fn(() => {
  const padCount = PADS_PER_SIDE * PADS_PER_SIDE;
  const seededInstance = instanceIndex.add(PAD_SEED);
  const padHash = hash(seededInstance);
  const padIndex = padHash.mul(padCount).floor();
  const padColumn = padIndex.mod(PADS_PER_SIDE);
  const padRow = padIndex.div(PADS_PER_SIDE).floor();
  const quadrantOffset = vec2(padColumn, padRow).div(PADS_PER_SIDE);
  return uv().add(quadrantOffset);
});

export const getLilyPosition = Fn<
  [position: Node<"vec3">, rippleHeight: Node<"float">],
  Node<"vec3">
>(([position, rippleHeight]) => {
  const swellTime = gameTime.mul(SWELL_SPEED);
  const swellPhaseX = position.x.mul(SWELL_FREQUENCY).add(swellTime);
  const swellPhaseZ = position.z.mul(SWELL_FREQUENCY).sub(swellTime);
  const swellAlongX = sin(swellPhaseX);
  const swellAlongZ = sin(swellPhaseZ);
  const swell = swellAlongX.add(swellAlongZ).mul(uniforms.uSwell);
  const playerDistance = position.xz.distance(uniforms.uPlayerPosition.xz);
  const playerProximity = smoothstep(DIP_RADIUS, 0, playerDistance);
  const playerInfluence = playerProximity.mul(uniforms.uPlayerOnWater);
  const freeFromPlayer = float(1).sub(playerInfluence);
  const rippleLift = rippleHeight.mul(uniforms.uRippleLift);
  const ripple = rippleLift.mul(freeFromPlayer);
  const dip = playerInfluence.mul(uniforms.uDipDepth);
  const heightOffset = swell.add(ripple).sub(dip);
  const surfaceOffset = vec3(0, heightOffset, 0);
  return position.add(surfaceOffset);
});
