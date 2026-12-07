import { InstancedMesh, PlaneGeometry, type Vector3 } from "three/webgpu";

import { ButterfliesCompute } from "./ButterfliesCompute";
import { config, uniforms } from "./butterfliesConfig";
import { debugButterflies } from "./butterfliesDebug";
import { ButterfliesMaterial } from "./ButterfliesMaterial";
import { computePass } from "../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../engine/render/compute/ComputeTask";
import { stage } from "../../engine/render/Stage";

export class Butterflies {
  constructor() {
    const butterfliesCompute = new ButterfliesCompute();
    const computeTask = new ComputeTask({
      label: "Butterflies",
      init: butterfliesCompute.computeInit,
      update: butterfliesCompute.computeUpdate,
    });
    computePass.add(computeTask, { phase: "simulation" });

    const geometry = new PlaneGeometry(1, 1);
    const material = new ButterfliesMaterial(butterfliesCompute);
    const mesh = new InstancedMesh(geometry, material, config.COUNT);
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);

    debugButterflies();
  }

  update(playerPosition: Vector3) {
    uniforms.uPlayerPosition.value.copy(playerPosition);
  }
}
