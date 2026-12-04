import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { Wind } from "../../Wind";
import type { Stage } from "../../../rendering/scene/Stage";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import { storage } from "three/tsl";
import {
  BufferAttribute,
  IndirectStorageBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  Vector3,
} from "three/webgpu";

import type { ComputeTask } from "../../../rendering/gpu/ComputeTask";
import { config, uniforms } from "./flowersConfig";
import { FlowersCompute } from "./FlowersCompute";
import { FlowersMaterial } from "./FlowersMaterial";
import { debugFlowers } from "./flowersDebug";
import { FlowersPetals } from "./FlowersPetals";

const { COUNT } = config;

const FLOWER_INDICES = new Uint8Array([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4]);

type FlowersDependencies = {
  assets: Assets;
  graphics: Graphics;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
};

export class Flowers {
  private mesh: Mesh;
  private computeTask: ComputeTask;
  private petals;

  constructor({
    assets,
    graphics,
    wind,
    stage,
    debugPanel,
  }: FlowersDependencies) {
    this.petals = new FlowersPetals(graphics, wind, stage);

    const geometry = this.createGeometry();
    geometry.rotateX(-Math.PI / 2);
    geometry.instanceCount = COUNT;

    const indexCount = FLOWER_INDICES.length;
    const indirectDrawAttribute = new IndirectStorageBufferAttribute(
      new Uint32Array([indexCount, 0, 0, 0, 0]),
      1,
    );

    const atomicIndirectDrawArguments = storage(
      indirectDrawAttribute,
      "uint",
      indirectDrawAttribute.count,
    ).toAtomic();

    const atomicCounter = atomicIndirectDrawArguments.element(1);
    geometry.setIndirect(indirectDrawAttribute);

    const flowersCompute = new FlowersCompute(
      assets,
      wind,
      stage,
      atomicCounter,
      this.petals.compute,
    );
    const material = new FlowersMaterial(
      assets,
      graphics,
      wind,
      flowersCompute,
    );
    const mesh = new Mesh(geometry, material);

    this.mesh = mesh;
    stage.mainScene.add(this.mesh);
    this.computeTask = graphics.createComputeTask({
      label: "Flowers",
      init: flowersCompute.computeInit,
      update: [
        flowersCompute.computeResetInstanceCount,
        flowersCompute.computeUpdate,
      ],
    });

    graphics.scheduleComputeTask(this.computeTask, {
      phase: "simulation",
      afterUpdate: this.finishUpdate,
    });

    debugFlowers(debugPanel);
  }

  private createGeometry() {
    const geometry = new InstancedBufferGeometry();

    const halfWidth = 0.5;
    const halfHeight = 0.5;

    const topLeftDepth = 0.15;
    const topRightDepth = 0.22;
    const bottomRightDepth = 0.35;
    const bottomLeftDepth = 0.27;

    const positions = new Float32Array([
      0,
      0,
      0,

      -halfWidth,
      halfHeight,
      -topLeftDepth,
      halfWidth,
      halfHeight,
      -topRightDepth,
      halfWidth,
      -halfHeight,
      -bottomRightDepth,
      -halfWidth,
      -halfHeight,
      -bottomLeftDepth,
    ]);

    const uvs = new Float32Array([
      0.5, 0.5,

      0, 1, 1, 1, 1, 0, 0, 0,
    ]);

    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
    geometry.setIndex(new BufferAttribute(FLOWER_INDICES, 1));

    return geometry;
  }

  update(delta: number, playerPosition: Vector3) {
    this.petals.update(delta, playerPosition);
    if (!this.computeTask.canUpdate) return;
    this.syncFrameUniforms(playerPosition);
  }

  private finishUpdate = () => {
    this.mesh.position.copy(uniforms.uPlayerPosition.value).setY(0);
  };

  private syncFrameUniforms(playerPosition: Vector3) {
    const dx = playerPosition.x - this.mesh.position.x;
    const dz = playerPosition.z - this.mesh.position.z;
    uniforms.uPlayerDeltaXZ.value.set(dx, dz);
    uniforms.uPlayerPosition.value.copy(playerPosition);
  }
}
