import { InstancedMesh, PlaneGeometry, Sphere, type Vector3 } from "three";
import { graphics, stage } from "../../../systems";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import type { Expedition33FlagCompute } from "./Expedition33FlagCompute";
import { petalConfig, petalUniforms } from "./expedition33PetalsConfig";
import { Expedition33PetalsCompute } from "./Expedition33PetalsCompute";
import { Expedition33PetalsMaterial } from "./Expedition33PetalsMaterial";

const { REACH, COUNT, MAX_STEP_SECONDS } = petalConfig;
const SHED_SEED_STEP = 0x9e3779b1;

export class Expedition33Petals {
  private compute: Expedition33PetalsCompute;
  readonly material: Expedition33PetalsMaterial;
  private computeTask: ComputeTask;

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

  update(delta: number) {
    petalUniforms.uShedSeed.value =
      (petalUniforms.uShedSeed.value + SHED_SEED_STEP) % 0x100000000;
    petalUniforms.uDelta.value = Math.min(delta, MAX_STEP_SECONDS);
    this.computeTask.update();
  }
}
