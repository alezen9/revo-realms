import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import { InstancedMesh, PlaneGeometry, type Vector3 } from "three/webgpu";

import { ButterfliesCompute } from "./ButterfliesCompute";
import { config, uniforms } from "./butterfliesConfig";
import { debugButterflies } from "./butterfliesDebug";
import { ButterfliesMaterial } from "./ButterfliesMaterial";

export class Butterflies {
  constructor(
    assets: Assets,
    graphics: Graphics,
    stage: Stage,
    debugPanel: DebugPanel,
  ) {
    const butterfliesCompute = new ButterfliesCompute(assets);
    const computeTask = graphics.createComputeTask({
      label: "Butterflies",
      init: butterfliesCompute.computeInit,
      update: butterfliesCompute.computeUpdate,
    });
    graphics.scheduleComputeTask(computeTask, { phase: "simulation" });

    const geometry = new PlaneGeometry(1, 1);
    const material = new ButterfliesMaterial(
      assets,
      graphics,
      butterfliesCompute,
    );
    const mesh = new InstancedMesh(geometry, material, config.COUNT);
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);

    debugButterflies(debugPanel);
  }

  update(playerPosition: Vector3) {
    uniforms.uPlayerPosition.value.copy(playerPosition);
  }
}
