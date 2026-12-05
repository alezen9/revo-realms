import type { Assets } from "../../assets/Assets";
import type { Stage } from "../../engine/render/Stage";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import { InstancedMesh, PlaneGeometry, type Vector3 } from "three/webgpu";

import { ButterfliesCompute } from "./ButterfliesCompute";
import { config, uniforms } from "./butterfliesConfig";
import { debugButterflies } from "./butterfliesDebug";
import { ButterfliesMaterial } from "./ButterfliesMaterial";
import { computePass } from "../../engine/render/compute/ComputePass";
import { createComputeTask } from "../../engine/render/compute/ComputeTask";

export class Butterflies {
  constructor(assets: Assets, stage: Stage, debugPanel: DebugPanel) {
    const butterfliesCompute = new ButterfliesCompute(assets);
    const computeTask = createComputeTask({
      label: "Butterflies",
      init: butterfliesCompute.computeInit,
      update: butterfliesCompute.computeUpdate,
    });
    computePass.add(computeTask, { phase: "simulation" });

    const geometry = new PlaneGeometry(1, 1);
    const material = new ButterfliesMaterial(assets, butterfliesCompute);
    const mesh = new InstancedMesh(geometry, material, config.COUNT);
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);

    debugButterflies(debugPanel);
  }

  update(playerPosition: Vector3) {
    uniforms.uPlayerPosition.value.copy(playerPosition);
  }
}
