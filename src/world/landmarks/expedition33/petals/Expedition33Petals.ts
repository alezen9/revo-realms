import type { Wind } from "../../../Wind";
import type { Stage } from "../../../../engine/render/Stage";
import { InstancedMesh, PlaneGeometry, Sphere, type Vector3 } from "three";

import type { Expedition33FlagCompute } from "../flag/Expedition33FlagCompute";
import { petalConfig, petalUniforms } from "./expedition33PetalsConfig";
import { Expedition33PetalsCompute } from "./Expedition33PetalsCompute";
import { Expedition33PetalsMaterial } from "./Expedition33PetalsMaterial";
import { computePass } from "../../../../engine/render/compute/ComputePass";
import { createComputeTask } from "../../../../engine/render/compute/ComputeTask";

const { REACH, COUNT, MAX_LIFE_SECONDS } = petalConfig;
const SHED_SEED_STEP = 0x9e3779b1;

export class Expedition33Petals {
  private readonly disposers: VoidFunction[] = [];

  private compute: Expedition33PetalsCompute;
  private hasPendingUpdate = false;
  private remainingLifeSeconds = 0;

  constructor(
    wind: Wind,
    stage: Stage,
    flagCompute: Expedition33FlagCompute,
    origin: Vector3,
  ) {
    this.compute = new Expedition33PetalsCompute(wind, flagCompute);
    const material = new Expedition33PetalsMaterial(this.compute);
    petalUniforms.uFlagOrigin.value.copy(origin);
    const computeTask = createComputeTask({
      label: "Expedition33 petals",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
      resources: this.compute.resources,
    });
    const unschedule = computePass.add(computeTask, {
      phase: "simulation",
      shouldUpdate: this.consumeUpdate,
    });

    const geometry = new PlaneGeometry(1, 1);
    geometry.boundingSphere = new Sphere(origin.clone(), REACH);
    const mesh = new InstancedMesh(geometry, material, COUNT);
    mesh.name = "expedition-33-petals";
    stage.mainScene.add(mesh);
    this.disposers.push(unschedule);
    this.disposers.push(material.dispose.bind(material));
    this.disposers.push(geometry.dispose.bind(geometry));
    this.disposers.push(mesh.dispose.bind(mesh));
    this.disposers.push(mesh.removeFromParent.bind(mesh));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  private consumeUpdate = () => {
    const hasPendingUpdate = this.hasPendingUpdate;
    this.hasPendingUpdate = false;
    return hasPendingUpdate;
  };

  update(delta: number, canShed: boolean) {
    if (delta <= 0) return;
    if (!canShed && this.remainingLifeSeconds <= 0) return;

    this.remainingLifeSeconds = canShed
      ? MAX_LIFE_SECONDS
      : Math.max(0, this.remainingLifeSeconds - delta);
    petalUniforms.uCanShed.value = canShed;
    petalUniforms.uShedSeed.value =
      (petalUniforms.uShedSeed.value + SHED_SEED_STEP) % 0x100000000;
    petalUniforms.uDelta.value = delta;
    this.hasPendingUpdate = true;
  }
}
