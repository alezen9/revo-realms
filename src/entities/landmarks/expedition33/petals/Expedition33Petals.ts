import { InstancedMesh, PlaneGeometry, Sphere, type Vector3 } from "three";
import { graphics, stage } from "../../../../systems";
import type { ComputeTask } from "../../../../systems/rendering/ComputeTask";
import type { Expedition33FlagCompute } from "../flag/Expedition33FlagCompute";
import { petalConfig, petalUniforms } from "./expedition33PetalsConfig";
import { Expedition33PetalsCompute } from "./Expedition33PetalsCompute";
import { Expedition33PetalsMaterial } from "./Expedition33PetalsMaterial";

const { REACH, COUNT, MAX_LIFE_SECONDS } = petalConfig;
const SHED_SEED_STEP = 0x9e3779b1;

export class Expedition33Petals {
  private compute: Expedition33PetalsCompute;
  readonly material: Expedition33PetalsMaterial;
  private computeTask: ComputeTask;
  private remainingLifeSeconds = 0;

  constructor(flagCompute: Expedition33FlagCompute, origin: Vector3) {
    this.compute = new Expedition33PetalsCompute(flagCompute);
    this.material = new Expedition33PetalsMaterial(this.compute);
    petalUniforms.uFlagOrigin.value.copy(origin);
    this.computeTask = graphics.createComputeTask({
      label: "Expedition33 petals",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
    });
    this.computeTask.init();

    const geometry = new PlaneGeometry(1, 1);
    geometry.boundingSphere = new Sphere(origin.clone(), REACH);
    const mesh = new InstancedMesh(geometry, this.material, COUNT);
    mesh.name = "expedition-33-petals";
    stage.mainScene.add(mesh);
  }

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
    this.computeTask.request();
  }
}
