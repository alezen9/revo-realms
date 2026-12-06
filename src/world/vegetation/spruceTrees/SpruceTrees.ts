import { GpuResources } from "../../../engine/render/compute/GpuResources";
import type { Assets } from "../../../engine/assets/Assets";
import type { Wind } from "../../Wind";
import type { Stage } from "../../../engine/render/Stage";
import type { DebugPanel } from "../../../engine/debug/DebugPanel";
import type { Physics } from "../../../engine/physics/Physics";
import { InstancedMesh, MathUtils, type Mesh } from "three";

import { SpruceTreeColliders } from "./SpruceTreeColliders";
import { SpruceTreesCompute } from "./SpruceTreesCompute";
import { canopySway, spruceShadowConfig, uniforms } from "./spruceTreesConfig";
import { debugSpruceTrees } from "./spruceTreesDebug";
import {
  SpruceTreesBarkMaterial,
  SpruceTreesCanopyMaterial,
} from "./SpruceTreesMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";

const WIND_RESPONSE = 8;
const barkShadow = { depthBias: spruceShadowConfig.barkBiasMeters };
const canopyShadow = { depthBias: spruceShadowConfig.canopyBiasMeters };

type SpruceTreesDependencies = {
  assets: Assets;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class SpruceTrees {
  private readonly disposers: VoidFunction[] = [];

  readonly colliders: SpruceTreeColliders;
  private compute: SpruceTreesCompute;

  private readonly wind: Wind;

  constructor({
    assets,
    wind,
    stage,
    debugPanel,
    physicsWorld,
  }: SpruceTreesDependencies) {
    this.wind = wind;

    const { spruceModel } = assets.resources;
    const { sprucePlacements } = assets.resources;
    const canopy = assets.getMesh("spruce-canopy", spruceModel);
    const bark = assets.getMesh("spruce-bark", spruceModel);
    const collider = assets.getObject("spruce-capsule-collider", spruceModel);
    const { buffer, byteOffset, byteLength } = sprucePlacements;
    const matrices = new Float32Array(buffer, byteOffset, byteLength / 4);

    this.compute = new SpruceTreesCompute(stage, matrices, bark, canopy);
    const computeTask = new ComputeTask({
      label: "Spruce trees",
      resources: new GpuResources(
        this.compute.placements,
        this.compute.visibleMatrices,
        this.compute.drawArgumentsAttribute,
      ),
      update: [
        this.compute.computeResetInstanceCounts,
        this.compute.computeCull,
      ],
    });

    this.disposers.push(computePass.add(computeTask, { phase: "visibility" }));

    const barkMaterial = new SpruceTreesBarkMaterial(
      atmosphere,
      assets.resources.spruceBarkDiffuse,
      assets.resources.spruceBarkNormal,
    );
    const canopyMaterial = new SpruceTreesCanopyMaterial(
      atmosphere,
      assets.resources.spruceCanopyDiffuse,
    );
    const barkMesh = this.createInstancedMesh(bark, barkMaterial, 0);
    const canopyMesh = this.createInstancedMesh(canopy, canopyMaterial, 1);
    this.disposers.push(barkMesh.dispose.bind(barkMesh));
    this.disposers.push(canopyMesh.dispose.bind(canopyMesh));
    this.disposers.push(barkMaterial.dispose.bind(barkMaterial));
    stage.mainScene.add(barkMesh);
    this.disposers.push(barkMesh.removeFromParent.bind(barkMesh));
    const barkCaster = shadowCasters.add(barkMesh, {
      placements: this.compute.placements,
      ...barkShadow,
    });
    this.disposers.push(barkCaster.remove);
    this.disposers.push(canopyMaterial.dispose.bind(canopyMaterial));
    stage.mainScene.add(canopyMesh);
    this.disposers.push(canopyMesh.removeFromParent.bind(canopyMesh));
    const canopyCaster = shadowCasters.add(canopyMesh, {
      placements: this.compute.placements,
      ...canopyShadow,
      opacityNode: canopyMaterial.shadowOpacity,
    });
    this.disposers.push(canopyCaster.remove);

    this.colliders = new SpruceTreeColliders(
      physicsWorld,
      collider.matrix,
      matrices,
    );
    this.disposers.push(this.colliders.dispose);

    const folder = debugSpruceTrees(
      debugPanel,
      barkShadow,
      canopyShadow,
      barkCaster,
      canopyCaster,
    );
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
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

  update = (delta: number) => {
    const { value: canopyWind } = uniforms.uCanopyWind;
    const { value: direction } = this.wind.uDirection;
    const { value: intensity } = this.wind.uIntensityDirectional;
    const targetX = direction.x * intensity;
    const targetZ = direction.y * intensity;
    const windX = MathUtils.damp(canopyWind.x, targetX, WIND_RESPONSE, delta);
    const windZ = MathUtils.damp(canopyWind.y, targetZ, WIND_RESPONSE, delta);
    canopyWind.set(windX, windZ);

    const windSpeedup = 1 + intensity * canopySway.windSpeedup;
    uniforms.uCanopySwayPhase.value += canopySway.speed * windSpeedup * delta;
  };
}
