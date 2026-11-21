import { DoubleSide } from "three";
import {
  float,
  Fn,
  hash,
  instanceIndex,
  normalMap,
  PI2,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../systems";
import { gameTime } from "../../systems/time/gameTime";
import { VSMReceiverStandardMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { config, uniforms } from "./waterLiliesConfig";

const {
  PADS_PER_SIDE,
  PAD_SEED,
  BOB_SPEED,
  SWELL_FREQUENCY,
  SWELL_SPEED,
  DIP_RADIUS,
} = config;

export class WaterLilyPadsMaterial extends VSMReceiverStandardMaterial {
  constructor(lilyPosition: Node<"vec3">) {
    super();
    this.side = DoubleSide;
    this.metalness = 0;

    const padUv = getPadUv();
    const diffuse = texture(assets.resources.waterLilyDiffuse, padUv);
    this.colorNode = diffuse.rgb
      .mul(uniforms.uTint)
      .mul(uniforms.uDiffuseScale);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.5;

    const normalSpecular = texture(assets.resources.waterLilyNormal, padUv);
    this.normalNode = normalMap(normalSpecular, uniforms.uNormalScale);
    const specular = normalSpecular.a;
    const roughness = float(1).sub(specular);
    this.roughnessNode = roughness.mul(uniforms.uRoughnessScale);

    this.positionNode = lilyPosition;
  }
}

export const getPadUv = Fn(() => {
  const padCount = PADS_PER_SIDE * PADS_PER_SIDE;
  const padIndex = hash(instanceIndex.add(PAD_SEED)).mul(padCount).floor();
  const padColumn = padIndex.mod(PADS_PER_SIDE);
  const padRow = padIndex.div(PADS_PER_SIDE).floor();
  const quadrantOffset = vec2(padColumn, padRow).div(PADS_PER_SIDE);
  return uv().add(quadrantOffset);
});

export const getLilyPosition = Fn<
  [position: Node<"vec3">, rippleHeight: Node<"float">],
  Node<"vec3">
>(([position, rippleHeight]) => {
  const bobPhase = hash(instanceIndex).mul(PI2).add(gameTime.mul(BOB_SPEED));
  const bob = sin(bobPhase).mul(uniforms.uBob);
  const swellTime = gameTime.mul(SWELL_SPEED);
  const swellAlongX = sin(position.x.mul(SWELL_FREQUENCY).add(swellTime));
  const swellAlongZ = sin(position.z.mul(SWELL_FREQUENCY).sub(swellTime));
  const swell = swellAlongX.add(swellAlongZ).mul(uniforms.uSwell);
  const playerDistance = position.xz.distance(uniforms.uPlayerPosition.xz);
  const playerProximity = smoothstep(DIP_RADIUS, 0, playerDistance);
  const playerPress = playerProximity.mul(uniforms.uPlayerPress);
  const freeFromPlayer = float(1).sub(playerPress);
  const rippleLift = rippleHeight.mul(uniforms.uRippleLift);
  const ripple = rippleLift.mul(freeFromPlayer);
  const dip = playerPress.mul(uniforms.uDipDepth);
  const heightOffset = bob.add(swell).add(ripple).sub(dip);
  return position.add(vec3(0, heightOffset, 0));
});
