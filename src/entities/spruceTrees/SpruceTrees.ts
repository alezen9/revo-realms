import { InstancedMesh, type Mesh } from "three";
import { instanceIndex, texture, vertexIndex } from "three/tsl";
import { assets, eventBus, graphics, stage } from "../../systems";
import type { ComputeTask } from "../../systems/rendering/ComputeTask";
import { createSpruceTreesColliders } from "./spruceTreesCollider";
import { SpruceTreesCompute } from "./SpruceTreesCompute";
import { debugSpruceTrees } from "./spruceTreesDebug";
import {
  SpruceTreesBarkMaterial,
  SpruceTreesCanopyMaterial,
} from "./SpruceTreesMaterial";

export class SpruceTrees {
  private compute: SpruceTreesCompute;
  private computeTask: ComputeTask;

  constructor() {
    const { spruceModel, sprucePlacements } = assets.resources;
    const canopy = assets.getMesh("spruce-canopy", spruceModel);
    const bark = assets.getMesh("spruce-bark", spruceModel);
    const collider = assets.getObject("spruce-capsule-collider", spruceModel);
    const { buffer, byteOffset, byteLength } = sprucePlacements;
    const matrices = new Float32Array(buffer, byteOffset, byteLength / 4);

    this.compute = new SpruceTreesCompute(matrices, bark, canopy);
    this.computeTask = graphics.createComputeTask({
      label: "Spruce trees",
      update: this.compute.computeUpdate,
    });

    const barkMaterial = new SpruceTreesBarkMaterial();
    const { canopyVertexCount, data1 } = this.compute;
    const canopyVertex = instanceIndex.mul(canopyVertexCount).add(vertexIndex);
    const canopyMaterial = new SpruceTreesCanopyMaterial(
      data1.element(canopyVertex).xyz,
    );
    const barkMesh = this.createInstancedMesh(bark, barkMaterial, 0);
    const canopyMesh = this.createInstancedMesh(canopy, canopyMaterial, 1);
    stage.mainScene.add(barkMesh, canopyMesh);
    graphics.vsmPass.registerCaster(barkMesh);
    const canopyDiffuse = texture(assets.resources.spruceCanopyDiffuse);
    graphics.vsmPass.registerCaster(canopyMesh, {
      fragment: { opacityNode: canopyDiffuse.a },
    });

    createSpruceTreesColliders(collider.matrix, matrices);

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugSpruceTrees([barkMaterial, canopyMaterial]);
  }

  private createInstancedMesh(
    part: Mesh,
    material: SpruceTreesBarkMaterial | SpruceTreesCanopyMaterial,
    draw: number,
  ) {
    const { geometry } = part;
    const mesh = new InstancedMesh(geometry, material, 0);
    mesh.instanceMatrix = this.compute.visibleMatrices;
    mesh.count = this.compute.visibleMatrices.count;
    mesh.frustumCulled = false;
    const drawArgumentsOffset = this.compute.getDrawArgumentsOffset(draw);
    geometry.setIndirect(
      this.compute.drawArgumentsAttribute,
      drawArgumentsOffset,
    );
    return mesh;
  }

  private onEngineUpdate = () => {
    this.computeTask.request();
  };
}
