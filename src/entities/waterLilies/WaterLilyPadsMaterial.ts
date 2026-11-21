import { DoubleSide } from "three";
import {
  Fn,
  hash,
  instanceIndex,
  normalMap,
  PI2,
  positionLocal,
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
  constructor() {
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
    this.roughnessNode = specular.oneMinus().mul(uniforms.uRoughnessScale);

    this.positionNode = getLilyPosition(positionLocal);
  }
}

export const getPadUv = Fn(() => {
  const padCount = PADS_PER_SIDE * PADS_PER_SIDE;
  const pad = hash(instanceIndex.add(PAD_SEED)).mul(padCount).floor();
  const quadrant = vec2(pad.mod(PADS_PER_SIDE), pad.div(PADS_PER_SIDE).floor());
  return uv().add(quadrant.div(PADS_PER_SIDE));
});

export const getLilyPosition = Fn<[position: Node<"vec3">], Node<"vec3">>(
  ([position]) => {
    const bobPhase = hash(instanceIndex).mul(PI2).add(gameTime.mul(BOB_SPEED));
    const bob = sin(bobPhase).mul(uniforms.uBob);
    const swellTime = gameTime.mul(SWELL_SPEED);
    const swellAlongX = sin(position.x.mul(SWELL_FREQUENCY).add(swellTime));
    const swellAlongZ = sin(position.z.mul(SWELL_FREQUENCY).sub(swellTime));
    const swell = swellAlongX.add(swellAlongZ).mul(uniforms.uSwell);
    const playerDistance = position.xz.distance(uniforms.uPlayerPosition.xz);
    const dip = smoothstep(DIP_RADIUS, 0, playerDistance)
      .mul(uniforms.uPlayerPress)
      .mul(uniforms.uDipDepth);
    return position.add(vec3(0, bob.add(swell).sub(dip), 0));
  },
);
