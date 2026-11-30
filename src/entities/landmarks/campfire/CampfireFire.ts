import { InstancedMesh, PlaneGeometry } from "three/webgpu";
import { eventBus, frustumCulling, graphics } from "../../../systems";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import { config } from "./campfireFireConfig";
import { CampfireFireCompute } from "./CampfireFireCompute";
import { CampfireFireMaterial } from "./CampfireFireMaterial";

const { COUNT } = config;

export class CampfireFire extends InstancedMesh {
  private computeTask: ComputeTask;
  private isOnScreen = false;

  constructor() {
    super(new PlaneGeometry(), undefined, COUNT);
    const fireCompute = new CampfireFireCompute();
    this.computeTask = graphics.createComputeTask({
      label: "Campfire particles",
      init: fireCompute.computeInit,
      update: fireCompute.computeUpdate,
    });
    this.computeTask.init();
    this.material = new CampfireFireMaterial(fireCompute);

    eventBus.on("engine-render-update-throttle-64x", this.onVisibilityCheck);
    eventBus.on("engine-render-update-throttle-2x", this.onComputeUpdate);
  }

  private onVisibilityCheck = () => {
    this.isOnScreen = frustumCulling.isMeshVisible(this);
  };

  private onComputeUpdate = () => {
    if (!this.isOnScreen) return;
    this.computeTask.request();
  };
}
