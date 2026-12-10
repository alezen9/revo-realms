import {
  DoubleSide,
  InstancedMesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3,
} from "three/webgpu";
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
  varying,
  vec3,
} from "three/tsl";

import { flowerUniforms } from "./FlowersCompute";
import {
  COUNT,
  FlowersPetalsCompute,
  GLINT_SHARPNESS,
  GROW_END,
  getLifetime,
  getPetalSeed,
  MAX_STEP_DISTANCE,
  petalUniforms,
  SEED_STREAMS,
  SHRINK_START,
  SPIN,
} from "./FlowersPetalsCompute";
import { getPetalMask } from "../../../engine/render/shaderLibrary/petals";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { stage } from "../../../engine/render/Stage";

const SHED_SEED_STEP = 0x9e3779b1;

export class FlowersPetals {
  readonly compute;
  private hasPendingUpdate = false;
  private playerStep = new Vector3();
  private previousPlayerPosition = new Vector3();
  private hasPreviousPosition = false;

  constructor() {
    this.compute = new FlowersPetalsCompute();

    const computeTask = new ComputeTask({
      label: "Flowers petals",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
    });
    computePass.add(computeTask, {
      phase: "simulation",
      shouldUpdate: this.consumeUpdate,
    });

    const mesh = new InstancedMesh(
      new PlaneGeometry(1, 1),
      new FlowersPetalsMaterial(this.compute),
      COUNT,
    );
    mesh.name = "flowers-petals";
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);
  }

  private consumeUpdate = () => {
    const hasPendingUpdate = this.hasPendingUpdate;
    this.hasPendingUpdate = false;
    return hasPendingUpdate;
  };

  update(delta: number, playerPosition: Vector3) {
    if (delta <= 0) return;

    if (!this.hasPreviousPosition)
      this.previousPlayerPosition.copy(playerPosition);
    this.hasPreviousPosition = true;

    this.playerStep.subVectors(playerPosition, this.previousPlayerPosition);
    this.previousPlayerPosition.copy(playerPosition);
    const stepDistance = Math.hypot(this.playerStep.x, this.playerStep.z);
    const isContinuousStep = stepDistance < MAX_STEP_DISTANCE;

    petalUniforms.uPlayerVelocity.value
      .copy(this.playerStep)
      .divideScalar(delta);
    petalUniforms.uPlayerStepDistance.value = isContinuousStep
      ? stepDistance
      : 0;
    petalUniforms.uShedSeed.value =
      (petalUniforms.uShedSeed.value + SHED_SEED_STEP) % 0x100000000;
    petalUniforms.uDelta.value = delta;

    this.hasPendingUpdate = true;
  }
}

class FlowersPetalsMaterial extends MeshBasicNodeMaterial {
  constructor(compute: FlowersPetalsCompute) {
    super();
    this.side = DoubleSide;
    this.alphaTest = 0.5;

    this.opacityNode = getPetalMask(uv());

    const petal = compute.data1.element(instanceIndex);
    const age = petal.w;
    const lifeRatio = age.div(getLifetime(instanceIndex));
    const grow = smoothstep(0, GROW_END, lifeRatio);
    const shrinkRamp = smoothstep(SHRINK_START, 1, lifeRatio);
    const shrink = float(1).sub(shrinkRamp);

    const sizeSeed = getPetalSeed(instanceIndex, SEED_STREAMS.size);
    const sizeVariation = mix(0.6, 1.4, sizeSeed.mul(sizeSeed));
    const size = petalUniforms.uSize.mul(sizeVariation).mul(grow).mul(shrink);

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
      .mul(SPIN);
    const rotation = tilt.add(spinRates.mul(age));
    this.positionNode = rotate(positionLocal.mul(size), rotation).add(
      petal.xyz,
    );

    const species = compute.data2.element(instanceIndex).w;
    const speciesColor = mix(
      mix(
        mix(flowerUniforms.uColor1, flowerUniforms.uColor2, step(0.5, species)),
        flowerUniforms.uColor3,
        step(1.5, species),
      ),
      flowerUniforms.uColor4,
      step(2.5, species),
    );
    const shadeSeed = getPetalSeed(instanceIndex, SEED_STREAMS.shade);
    const shade = mix(0.8, 1, shadeSeed);
    const towardTipShade = mix(0.85, 1, uv().y);
    const facing = varying(rotate(vec3(0, 0, 1), rotation));
    const { uSunDirection } = atmosphere;
    const sunFacing = facing.dot(uSunDirection).abs();
    const glint = sunFacing.pow(GLINT_SHARPNESS).mul(petalUniforms.uGlint);
    this.colorNode = speciesColor
      .mul(shade)
      .mul(towardTipShade)
      .mul(flowerUniforms.uBrightness)
      .mul(glint.add(1));
  }
}
