import { InstancedMesh, MathUtils, type Mesh } from "three";
import { texture } from "three/tsl";
import type { State } from "../../Game";
import { assets, eventBus, graphics, stage, wind } from "../../systems";
import type { ComputeTask } from "../../systems/rendering/ComputeTask";
import { createSpruceTreesColliders } from "./spruceTreesCollider";
import { SpruceTreesCompute } from "./SpruceTreesCompute";
import { canopySway, spruceShadowConfig, uniforms } from "./spruceTreesConfig";
import { debugSpruceTrees } from "./spruceTreesDebug";
import {
  SpruceTreesBarkMaterial,
  SpruceTreesCanopyMaterial,
} from "./SpruceTreesMaterial";

const WIND_RESPONSE = 8;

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
      update: [
        this.compute.computeResetInstanceCounts,
        this.compute.computeCull,
      ],
    });

    const barkMaterial = new SpruceTreesBarkMaterial();
    const canopyMaterial = new SpruceTreesCanopyMaterial();
    const barkMesh = this.createInstancedMesh(bark, barkMaterial, 0);
    const canopyMesh = this.createInstancedMesh(canopy, canopyMaterial, 1);
    stage.mainScene.add(barkMesh, canopyMesh);
    const barkShadow = { depthBias: spruceShadowConfig.barkBiasMeters };
    const canopyShadow = { depthBias: spruceShadowConfig.canopyBiasMeters };
    graphics.vsmPass.registerCaster(barkMesh, {
      id: "spruce-bark",
      ...barkShadow,
    });
    const canopyDiffuse = texture(assets.resources.spruceCanopyDiffuse);
    graphics.vsmPass.registerCaster(canopyMesh, {
      id: "spruce-canopy",
      ...canopyShadow,
      opacityNode: canopyDiffuse.a,
    });

    createSpruceTreesColliders(collider.matrix, matrices);

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugSpruceTrees([barkMaterial, canopyMaterial], barkShadow, canopyShadow);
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

  private onEngineUpdate = ({ delta }: State) => {
    const { value: canopyWind } = uniforms.uCanopyWind;
    const { value: direction } = wind.uDirection;
    const { value: intensity } = wind.uIntensityDirectional;
    const targetX = direction.x * intensity;
    const targetZ = direction.y * intensity;
    const windX = MathUtils.damp(canopyWind.x, targetX, WIND_RESPONSE, delta);
    const windZ = MathUtils.damp(canopyWind.y, targetZ, WIND_RESPONSE, delta);
    canopyWind.set(windX, windZ);

    const windSpeedup = 1 + intensity * canopySway.windSpeedup;
    uniforms.uCanopySwayPhase.value += canopySway.speed * windSpeedup * delta;
    this.computeTask.update();
  };
}
