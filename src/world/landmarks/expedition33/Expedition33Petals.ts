import {
  DoubleSide,
  InstancedMesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Sphere,
  type StorageBufferNode,
  type Vector3,
} from "three/webgpu";
import {
  float,
  instanceIndex,
  mix,
  positionLocal,
  rotate,
  smoothstep,
  step,
  TWO_PI,
  uv,
  vec3,
} from "three/tsl";
import {
  COUNT,
  Expedition33PetalsCompute,
  getLifetime,
  getPetalSeed,
  MAX_LIFE_SECONDS,
  petalUniforms,
  SEED_STREAMS,
} from "./Expedition33PetalsCompute";
import { getPetalMask } from "../../../engine/render/shaderLibrary/petals";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { stage } from "../../../engine/render/Stage";

const REACH = 30;
const FADE_IN_END = 0.05;
const FADE_OUT_START = 0.6;
const SHED_SEED_STEP = 0x9e3779b1;

export class Expedition33Petals {
  private isSimulating = false;
  private remainingLifeSeconds = 0;

  constructor(origin: Vector3, flagPositions: StorageBufferNode<"vec4">) {
    const compute = new Expedition33PetalsCompute(flagPositions);
    petalUniforms.uFlagOrigin.value.copy(origin);
    const task = new ComputeTask({
      label: "Expedition33 petals",
      init: compute.computeInit,
      update: compute.computeUpdate,
    });
    computePass.add(task, {
      phase: "simulation",
      shouldUpdate: this.getIsSimulating,
    });

    const geometry = new PlaneGeometry(1, 1);
    geometry.boundingSphere = new Sphere(origin.clone(), REACH);
    const material = new Expedition33PetalsMaterial(compute);
    const mesh = new InstancedMesh(geometry, material, COUNT);
    mesh.name = "expedition-33-petals";
    stage.mainScene.add(mesh);
  }

  update(delta: number, canShed: boolean) {
    const hasLivePetals = this.remainingLifeSeconds > 0;
    this.isSimulating = delta > 0 && (canShed || hasLivePetals);
    if (!this.isSimulating) return;

    this.remainingLifeSeconds = canShed
      ? MAX_LIFE_SECONDS
      : Math.max(0, this.remainingLifeSeconds - delta);
    petalUniforms.uCanShed.value = canShed;
    petalUniforms.uShedSeed.value =
      (petalUniforms.uShedSeed.value + SHED_SEED_STEP) % 0x100000000;
    petalUniforms.uDelta.value = delta;
  }

  private getIsSimulating = () => this.isSimulating;
}

class Expedition33PetalsMaterial extends MeshBasicNodeMaterial {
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
    const spinSeeds = vec3(
      getPetalSeed(instanceIndex, SEED_STREAMS.spinX),
      getPetalSeed(instanceIndex, SEED_STREAMS.spinY),
      getPetalSeed(instanceIndex, SEED_STREAMS.spinZ),
    );
    const spinRates = spinSeeds.mul(2).sub(1).mul(petalUniforms.uSpin);
    const rotation = tilt.add(spinRates.mul(age));
    const rotated = rotate(positionLocal.mul(size), rotation);
    this.positionNode = rotated.add(petal.xyz);

    this.opacityNode = getPetalMask(uv());

    const whiteSeed = getPetalSeed(instanceIndex, SEED_STREAMS.white);
    const isWhite = step(float(1).sub(petalUniforms.uWhiteShare), whiteSeed);
    const { uBordeaux, uWhite } = petalUniforms;
    this.colorNode = mix(uBordeaux, uWhite, isWhite);
  }
}
