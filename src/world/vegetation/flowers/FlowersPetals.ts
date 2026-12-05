import type { Wind } from "../../Wind";
import type { Stage } from "../../../engine/render/Stage";
import { InstancedMesh, PlaneGeometry, Vector3 } from "three";

import { petalConfig, petalUniforms } from "./flowersPetalsConfig";
import { FlowersPetalsCompute } from "./FlowersPetalsCompute";
import { FlowersPetalsMaterial } from "./FlowersPetalsMaterial";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { createComputeTask } from "../../../engine/render/compute/ComputeTask";

const { COUNT, MAX_STEP_DISTANCE } = petalConfig;
const SHED_SEED_STEP = 0x9e3779b1;

export class FlowersPetals {
  readonly compute;
  readonly material;
  private hasPendingUpdate = false;
  private playerStep = new Vector3();
  private previousPlayerPosition = new Vector3();
  private hasPreviousPosition = false;

  constructor(wind: Wind, stage: Stage) {
    this.compute = new FlowersPetalsCompute(wind);
    this.material = new FlowersPetalsMaterial(this.compute);

    const computeTask = createComputeTask({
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
      this.material,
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
