import { storage } from "three/tsl";
import {
  IndirectStorageBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
} from "three/webgpu";
import { assets, eventBus, graphics, stage } from "../../../systems";
import { type State } from "../../../Game";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import { config, uniforms } from "./pampasConfig";
import { PampasBirds } from "./PampasBirds";
import { PampasCompute } from "./PampasCompute";
import { debugPampas } from "./pampasDebug";
import { PampasMaterial } from "./PampasMaterial";

const { COUNT } = config;

export class Pampas {
  private mesh: Mesh;
  private computeTask: ComputeTask;
  private birds = new PampasBirds();

  constructor() {
    const { pampasModel } = assets.resources;
    const model = assets.getMesh("pampas", pampasModel);
    model.geometry.computeBoundingBox();
    const { boundingBox } = model.geometry;
    if (!boundingBox) {
      throw new Error("[Pampas] geometry bounds are unavailable");
    }
    uniforms.uModelCenterY.value =
      (boundingBox.min.y + boundingBox.max.y) * 0.5;
    uniforms.uModelHalfHeight.value =
      (boundingBox.max.y - boundingBox.min.y) * 0.5;
    const maxX = Math.max(
      Math.abs(boundingBox.min.x),
      Math.abs(boundingBox.max.x),
    );
    const maxZ = Math.max(
      Math.abs(boundingBox.min.z),
      Math.abs(boundingBox.max.z),
    );
    uniforms.uModelRadiusXZ.value = Math.hypot(maxX, maxZ);
    const maxHeight = Math.max(
      Math.abs(boundingBox.min.y),
      Math.abs(boundingBox.max.y),
    );
    uniforms.uModelBendFactor.value = (maxHeight / config.PLANT_HEIGHT) ** 2;
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute("position", model.geometry.getAttribute("position"));
    geometry.setAttribute("uv", model.geometry.getAttribute("uv"));
    geometry.setIndex(model.geometry.getIndex());
    geometry.instanceCount = COUNT;

    const indexCount = geometry.index?.count ?? 0;
    const indirectDrawAttribute = new IndirectStorageBufferAttribute(
      // indexCount, instanceCount, firstIndex, baseVertex, firstInstance
      new Uint32Array([indexCount, 0, 0, 0, 0]),
      1,
    );
    const atomicIndirectDrawArguments = storage(
      indirectDrawAttribute,
      "uint",
      indirectDrawAttribute.count,
    ).toAtomic();
    const atomicInstanceCount = atomicIndirectDrawArguments.element(1);
    geometry.setIndirect(indirectDrawAttribute);

    const pampasCompute = new PampasCompute(
      atomicInstanceCount,
      this.birds.compute,
    );
    const material = new PampasMaterial(pampasCompute);
    this.mesh = new Mesh(geometry, material);
    stage.mainScene.add(this.mesh);

    this.computeTask = graphics.createComputeTask({
      label: "Pampas",
      init: pampasCompute.computeInit,
      update: [
        pampasCompute.computeResetInstanceCount,
        pampasCompute.computeUpdate,
      ],
    });
    this.computeTask.init();

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugPampas([material, this.birds.material]);
  }

  private onEngineUpdate = ({ delta, player }: State) => {
    this.birds.update(delta, player.position);
    if (!this.computeTask.canUpdate) return;
    this.computeTask.update();

    const deltaX = player.position.x - this.mesh.position.x;
    const deltaZ = player.position.z - this.mesh.position.z;
    uniforms.uPlayerDeltaXZ.value.set(deltaX, deltaZ);
    uniforms.uPlayerPosition.value.copy(player.position);
    this.mesh.position.copy(player.position).setY(0);
  };
}
