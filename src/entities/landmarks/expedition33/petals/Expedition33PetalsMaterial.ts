import { DoubleSide } from "three/webgpu";
import {
  TWO_PI,
  float,
  instanceIndex,
  mix,
  positionLocal,
  rotate,
  smoothstep,
  step,
  uv,
  vec3,
} from "three/tsl";
import { lighting } from "../../../../systems";
import { WireframeBasicMaterial } from "../../../../systems/rendering/WireframeMaterials";
import { getPetalMask } from "../../../../shaders/petals";
import { petalConfig, petalUniforms } from "./expedition33PetalsConfig";
import {
  SEED_STREAMS,
  getLifetime,
  getPetalSeed,
  type Expedition33PetalsCompute,
} from "./Expedition33PetalsCompute";

const { FADE_IN_END, FADE_OUT_START } = petalConfig;

export class Expedition33PetalsMaterial extends WireframeBasicMaterial {
  constructor(compute: Expedition33PetalsCompute) {
    super();
    this.side = DoubleSide;
    this.alphaTest = 0.5;

    const petal = compute.data1.element(instanceIndex);
    const age = petal.w;
    const lifeRatio = age.div(getLifetime(instanceIndex));
    const fadeIn = smoothstep(0, FADE_IN_END, lifeRatio);
    const fadeOutRamp = smoothstep(FADE_OUT_START, 1, lifeRatio);
    const fadeOut = float(1).sub(fadeOutRamp);

    const sizeSeed = getPetalSeed(instanceIndex, SEED_STREAMS.size);
    const size = petalUniforms.uSize
      .mul(mix(0.7, 1.3, sizeSeed))
      .mul(fadeIn)
      .mul(fadeOut);

    const tilt = vec3(
      getPetalSeed(instanceIndex, SEED_STREAMS.tiltX),
      getPetalSeed(instanceIndex, SEED_STREAMS.tiltY),
      getPetalSeed(instanceIndex, SEED_STREAMS.tiltZ),
    ).mul(TWO_PI);
    const spinRates = vec3(
      getPetalSeed(instanceIndex, SEED_STREAMS.spinX),
      getPetalSeed(instanceIndex, SEED_STREAMS.spinY),
      getPetalSeed(instanceIndex, SEED_STREAMS.spinZ),
    )
      .mul(2)
      .sub(1)
      .mul(petalUniforms.uSpin);
    const rotation = tilt.add(spinRates.mul(age));
    this.positionNode = rotate(positionLocal.mul(size), rotation).add(
      petal.xyz,
    );

    this.opacityNode = getPetalMask(uv());

    const whiteSeed = getPetalSeed(instanceIndex, SEED_STREAMS.white);
    const isWhite = step(float(1).sub(petalUniforms.uWhiteShare), whiteSeed);
    const petalColor = mix(
      petalUniforms.uBordeaux,
      petalUniforms.uWhite,
      isWhite,
    );
    this.colorNode = petalColor.mul(lighting.uUnlitSurfaceLight);
  }
}
