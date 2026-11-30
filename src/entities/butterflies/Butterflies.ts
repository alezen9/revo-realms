import { InstancedMesh, PlaneGeometry } from "three/webgpu";
import { type State } from "../../Game";
import { eventBus, graphics, stage } from "../../systems";
import type { ComputeTask } from "../../systems/rendering/ComputeTask";
import { ButterfliesCompute } from "./ButterfliesCompute";
import { config, uniforms } from "./butterfliesConfig";
import { debugButterflies } from "./butterfliesDebug";
import { ButterfliesMaterial } from "./ButterfliesMaterial";

export class Butterflies {
  private computeTask: ComputeTask;

  constructor() {
    const butterfliesCompute = new ButterfliesCompute();
    this.computeTask = graphics.createComputeTask({
      label: "Butterflies",
      init: butterfliesCompute.computeInit,
      update: butterfliesCompute.computeUpdate,
    });
    this.computeTask.init();

    const geometry = new PlaneGeometry(1, 1);
    const material = new ButterfliesMaterial(butterfliesCompute);
    const mesh = new InstancedMesh(geometry, material, config.COUNT);
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugButterflies(material);
  }

  private onEngineUpdate = ({ player }: State) => {
    uniforms.uPlayerPosition.value.copy(player.position);
    this.computeTask.request();
  };
}
