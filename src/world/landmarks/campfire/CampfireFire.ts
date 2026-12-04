import type { Graphics } from "../../../rendering/Graphics";
import type { Stage } from "../../../rendering/scene/Stage";
import {
  InstancedMesh,
  PlaneGeometry,
  Sphere,
  Vector3,
  type Texture,
} from "three/webgpu";

import { config } from "./campfireFireConfig";
import { CampfireFireCompute } from "./CampfireFireCompute";
import { CampfireFireMaterial } from "./CampfireFireMaterial";

const { COUNT, HEIGHT, RADIUS, SCALE } = config;
const MAX_PARTICLE_RADIUS_METERS = RADIUS * 1.05 + 1.25;

export class CampfireFire extends InstancedMesh<
  PlaneGeometry,
  CampfireFireMaterial
> {
  private readonly unschedule: VoidFunction;
  constructor(
    graphics: Graphics,
    private readonly stage: Stage,
    fireSprites: Texture,
  ) {
    super(new PlaneGeometry(), undefined, COUNT);
    const fireCompute = new CampfireFireCompute();
    const task = graphics.createComputeTask({
      label: "Campfire particles",
      init: fireCompute.computeInit,
      update: fireCompute.computeUpdate,
      outputs: { particles: fireCompute.data1, sparkFlags: fireCompute.data2 },
      resources: fireCompute.resources,
    });
    const material = new CampfireFireMaterial(task.outputs, fireSprites);
    this.material = material;
    this.boundingSphere = new Sphere(
      new Vector3(0, HEIGHT, 0),
      Math.hypot(HEIGHT, MAX_PARTICLE_RADIUS_METERS) + SCALE,
    );
    this.unschedule = graphics.scheduleComputeTask(task, {
      phase: "simulation",
      shouldUpdate: this.isVisibleInView,
    });
  }

  override dispose() {
    this.unschedule();
    this.removeFromParent();
    this.material.dispose();
    this.geometry.dispose();
    super.dispose();
  }

  private isVisibleInView = () => this.stage.isInPlayerFrustum(this);
}
